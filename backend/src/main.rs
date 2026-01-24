use axum::{
    extract::{ws::Message, ws::WebSocket, ws::WebSocketUpgrade, State},
    response::IntoResponse,
    routing::get,
    Router,
};
use futures::{SinkExt, StreamExt};
use iroh::discovery::mdns::MdnsDiscovery;
use iroh::discovery::static_provider::StaticProvider;
use iroh::protocol::Router as IrohRouter;
use iroh::Endpoint;
use iroh_blobs::{BlobsProtocol, ALPN as BLOBS_ALPN};
use iroh_blobs::store::mem::MemStore;
use iroh_docs::api::Doc;
use iroh_docs::api::protocol::ShareMode;
use iroh_docs::engine::LiveEvent;
use iroh_docs::protocol::Docs;
use iroh_docs::{AuthorId, DocTicket, ALPN as DOCS_ALPN};
use iroh_docs::store::Query;
use iroh_gossip::api::{Event as GossipEvent, GossipReceiver, GossipSender};
use iroh_gossip::{Gossip, TopicId, ALPN as GOSSIP_ALPN};
use std::{
    error::Error,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    str::FromStr,
    time::{SystemTime, UNIX_EPOCH},
};
use std::pin::Pin;
use tokio::{select, sync::broadcast, sync::mpsc};
use tokio::io::AsyncReadExt;
use tracing::{info, warn};

mod messages;
use messages::{ClientMessage, ServerMessage};

type AnyError = Box<dyn Error + Send + Sync>;

const TEXT_KEY: &[u8] = b"text";
type DocEventStream = Pin<Box<dyn futures::Stream<Item = Result<LiveEvent, anyhow::Error>> + Send>>;

#[derive(Clone)]
struct AppState {
    peer_id: String,
    doc_ticket: Option<String>,
    outbound: broadcast::Sender<ServerMessage>,
    inbound: mpsc::Sender<ClientMessage>,
    doc: Doc,
    blobs: MemStore,
}

#[tokio::main]
async fn main() -> Result<(), AnyError> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::from_default_env()
                .add_directive("info".parse()?),
        )
        .init();

    let args = Args::from_env()?;

    let parsed_ticket = match args.ticket.as_deref() {
        Some(ticket) => Some(DocTicket::from_str(ticket)?),
        None => None,
    };

    let mut endpoint_builder = Endpoint::builder()
        .bind_addr_v4(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, args.p2p_port))
        .discovery(MdnsDiscovery::builder());

    if let Some(ticket) = &parsed_ticket {
        endpoint_builder = endpoint_builder.discovery(StaticProvider::from_endpoint_info(
            ticket.nodes.clone(),
        ));
    }

    let endpoint = endpoint_builder.bind().await?;

    let peer_id = endpoint.id().to_string();

    let blobs = MemStore::default();
    let gossip = Gossip::builder().spawn(endpoint.clone());
    let docs = Docs::memory()
        .spawn(endpoint.clone(), blobs.clone().into(), gossip.clone())
        .await?;

    let _router = IrohRouter::builder(endpoint.clone())
        .accept(BLOBS_ALPN, BlobsProtocol::new(&blobs, None))
        .accept(GOSSIP_ALPN, gossip.clone())
        .accept(DOCS_ALPN, docs.clone())
        .spawn();

    let author = docs.author_default().await?;

    let (doc, doc_events, doc_ticket, bootstrap_peers) = if let Some(ticket) = parsed_ticket {
        let bootstrap_peers = ticket.nodes.iter().map(|node| node.id).collect::<Vec<_>>();
        let (doc, events) = docs.import_and_subscribe(ticket).await?;
        let events: DocEventStream = Box::pin(events);
        (doc, events, None, bootstrap_peers)
    } else {
        let doc = docs.create().await?;
        let events: DocEventStream = Box::pin(doc.subscribe().await?);
        let ticket = match doc.share(ShareMode::Write, Default::default()).await {
            Ok(ticket) => Some(ticket.to_string()),
            Err(err) => {
                warn!("Failed to create doc ticket: {err}");
                None
            }
        };
        (doc, events, ticket, Vec::new())
    };

    if let Some(ticket) = &doc_ticket {
        info!("Doc ticket (share this with peers): {ticket}");
    }

    let topic = TopicId::from_bytes(*blake3::hash(args.room.as_bytes()).as_bytes());
    let gossip_topic = gossip.subscribe(topic.clone(), bootstrap_peers).await?;
    let (gossip_tx, gossip_rx) = gossip_topic.split();

    let (outbound, _) = broadcast::channel(256);
    let (inbound, inbound_rx) = mpsc::channel(256);

    let state = AppState {
        peer_id: peer_id.clone(),
        doc_ticket: doc_ticket.clone(),
        outbound: outbound.clone(),
        inbound: inbound.clone(),
        doc: doc.clone(),
        blobs: blobs.clone(),
    };

    let ws_addr = SocketAddr::from(([127, 0, 0, 1], args.ws_port));
    let app = Router::new()
        .route("/ws", get(ws_handler))
        .with_state(state.clone());

    info!("Backend WS listening on ws://{ws_addr}");
    info!("Iroh node id: {peer_id}");

    let ws_task = tokio::spawn(async move {
        if let Err(err) = axum::Server::bind(&ws_addr)
            .serve(app.into_make_service())
            .await
        {
            warn!("WebSocket server exited: {err}");
        }
    });

    let outbound_for_p2p = outbound.clone();
    let outbound_for_doc = outbound.clone();
    let doc_for_p2p = doc.clone();

    let p2p_task = tokio::spawn(async move {
        run_p2p(
            gossip_rx,
            gossip_tx,
            peer_id,
            outbound_for_p2p,
            inbound_rx,
            doc_for_p2p,
            author,
        )
        .await;
    });

    let doc_task = tokio::spawn(async move {
        watch_doc(doc_events, doc, blobs, outbound_for_doc).await;
    });

    select! {
        _ = ws_task => {},
        _ = p2p_task => {},
        _ = doc_task => {},
    }

    Ok(())
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(stream: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = stream.split();

    let hello = ServerMessage::Hello {
        peer_id: state.peer_id.clone(),
        doc_ticket: state.doc_ticket.clone(),
    };
    let _ = sender
        .send(Message::Text(serde_json::to_string(&hello).unwrap_or_default()))
        .await;

    if let Some(text) = read_text(&state.doc, &state.blobs).await {
        let msg = ServerMessage::DocState { text };
        let _ = sender
            .send(Message::Text(serde_json::to_string(&msg).unwrap_or_default()))
            .await;
    }

    let mut outbound_rx = state.outbound.subscribe();
    let inbound_tx = state.inbound.clone();

    let mut send_task = tokio::spawn(async move {
        while let Ok(message) = outbound_rx.recv().await {
            if let Ok(payload) = serde_json::to_string(&message) {
                if sender.send(Message::Text(payload)).await.is_err() {
                    break;
                }
            }
        }
    });

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(message)) = receiver.next().await {
            if let Message::Text(text) = message {
                if let Ok(client_msg) = serde_json::from_str::<ClientMessage>(&text) {
                    let _ = inbound_tx.send(client_msg).await;
                }
            }
        }
    });

    select! {
        _ = &mut send_task => {
            recv_task.abort();
        }
        _ = &mut recv_task => {
            send_task.abort();
        }
    }
}

async fn run_p2p(
    mut gossip_rx: GossipReceiver,
    gossip_tx: GossipSender,
    local_peer_id: String,
    outbound: broadcast::Sender<ServerMessage>,
    mut inbound: mpsc::Receiver<ClientMessage>,
    doc: Doc,
    author: AuthorId,
) {
    loop {
        select! {
            event = gossip_rx.next() => {
                match event {
                    Some(Ok(GossipEvent::Received(event))) => {
                        if let Ok(msg) = serde_json::from_slice::<ServerMessage>(&event.content) {
                            if let ServerMessage::Cursor { peer_id, .. } = &msg {
                                if peer_id == &local_peer_id {
                                    continue;
                                }
                            }
                            let _ = outbound.send(msg);
                        }
                    }
                    Some(Ok(GossipEvent::NeighborUp(peer_id))) => {
                        info!("Gossip neighbor up: {peer_id}");
                    }
                    Some(Ok(GossipEvent::NeighborDown(peer_id))) => {
                        info!("Gossip neighbor down: {peer_id}");
                    }
                    Some(Ok(GossipEvent::Lagged)) => {
                        warn!("Gossip lagged; missed messages.");
                    }
                    Some(Err(err)) => {
                        warn!("Gossip receiver error: {err}");
                        break;
                    }
                    None => {
                        warn!("Gossip receiver closed.");
                        break;
                    }
                }
            }
            Some(client_msg) = inbound.recv() => {
                match client_msg {
                    ClientMessage::Cursor { x, y } => {
                        let msg = ServerMessage::Cursor {
                            peer_id: local_peer_id.clone(),
                            x,
                            y,
                            ts: now_millis(),
                        };
                        if let Ok(payload) = serde_json::to_vec(&msg) {
                            let _ = gossip_tx.broadcast(payload.into()).await;
                        }
                        let _ = outbound.send(msg);
                    }
                    ClientMessage::DocUpdate { text } => {
                        let _ = doc
                            .set_bytes(author.clone(), TEXT_KEY.to_vec(), text.into_bytes())
                            .await;
                    }
                    ClientMessage::Ping => {}
                }
            }
        }
    }
}

async fn watch_doc(
    events: DocEventStream,
    doc: Doc,
    blobs: MemStore,
    outbound: broadcast::Sender<ServerMessage>,
) {
    let mut events = Box::pin(events);
    let mut last_text: Option<String> = None;

    while let Some(event) = events.next().await {
        match event {
            Ok(LiveEvent::InsertLocal { .. })
            | Ok(LiveEvent::InsertRemote { .. })
            | Ok(LiveEvent::ContentReady { .. }) => {
                if let Some(text) = read_text(&doc, &blobs).await {
                    if last_text.as_deref() != Some(&text) {
                        last_text = Some(text.clone());
                        let _ = outbound.send(ServerMessage::DocUpdate { text });
                    }
                }
            }
            Ok(_) => {}
            Err(err) => {
                warn!("Doc event error: {err}");
                break;
            }
        }
    }
}

async fn read_text(doc: &Doc, blobs: &MemStore) -> Option<String> {
    let query = Query::single_latest_per_key()
        .key_exact(TEXT_KEY.to_vec())
        .build();

    let entry = match doc.get_one(query).await {
        Ok(Some(entry)) => entry,
        Ok(None) => return Some(String::new()),
        Err(_) => return None,
    };

    if entry.is_empty() {
        return Some(String::new());
    }

    let mut reader = blobs.reader(entry.content_hash());
    let mut buffer = Vec::new();
    if reader.read_to_end(&mut buffer).await.is_err() {
        return None;
    }

    Some(String::from_utf8(buffer).unwrap_or_default())
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or_default()
}

struct Args {
    p2p_port: u16,
    ws_port: u16,
    room: String,
    ticket: Option<String>,
}

impl Args {
    fn from_env() -> Result<Self, AnyError> {
        let mut p2p_port = 9000;
        let mut ws_port = 3210;
        let mut room = "default".to_string();
        let mut ticket = None;

        let mut args = std::env::args().skip(1);
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--p2p-port" => {
                    let value = args.next().ok_or("--p2p-port requires a value")?;
                    p2p_port = value.parse()?;
                }
                "--ws-port" => {
                    let value = args.next().ok_or("--ws-port requires a value")?;
                    ws_port = value.parse()?;
                }
                "--room" => {
                    let value = args.next().ok_or("--room requires a value")?;
                    room = value;
                }
                "--ticket" => {
                    let value = args.next().ok_or("--ticket requires a value")?;
                    ticket = Some(value);
                }
                "--help" | "-h" => {
                    print_help();
                    std::process::exit(0);
                }
                other => {
                    return Err(format!("Unknown argument: {other}").into());
                }
            }
        }

        Ok(Self {
            p2p_port,
            ws_port,
            room,
            ticket,
        })
    }
}

fn print_help() {
    println!(
        "fire-moss-backend\n\
         \n\
         Usage:\n\
           backend --p2p-port <port> --ws-port <port> --room <name> [--ticket <doc-ticket>]\n\
         \n\
         Defaults:\n\
           --p2p-port 9000\n\
           --ws-port 3210\n\
           --room default\n"
    );
}

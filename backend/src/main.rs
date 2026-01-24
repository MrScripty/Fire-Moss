use axum::{
    extract::{ws::Message, ws::WebSocket, ws::WebSocketUpgrade, State},
    response::IntoResponse,
    routing::get,
    Router,
};
use futures::{SinkExt, StreamExt};
use libp2p::{
    gossipsub,
    identity,
    mdns,
    noise,
    swarm::SwarmEvent,
    tcp,
    yamux, Multiaddr, PeerId, Swarm,
};
use std::{
    error::Error,
    net::SocketAddr,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{select, sync::broadcast, sync::mpsc};
use tracing::{info, warn};

mod messages;
use messages::{ClientMessage, ServerMessage};

type AnyError = Box<dyn Error + Send + Sync>;

#[derive(Clone)]
struct AppState {
    peer_id: String,
    outbound: broadcast::Sender<ServerMessage>,
    inbound: mpsc::Sender<ClientMessage>,
}

#[derive(libp2p::swarm::NetworkBehaviour)]
#[behaviour(to_swarm = "AppEvent")]
struct AppBehaviour {
    gossipsub: gossipsub::Behaviour,
    mdns: mdns::tokio::Behaviour,
}

enum AppEvent {
    Gossipsub(gossipsub::Event),
    Mdns(mdns::Event),
}

impl From<gossipsub::Event> for AppEvent {
    fn from(event: gossipsub::Event) -> Self {
        AppEvent::Gossipsub(event)
    }
}

impl From<mdns::Event> for AppEvent {
    fn from(event: mdns::Event) -> Self {
        AppEvent::Mdns(event)
    }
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

    let local_key = identity::Keypair::generate_ed25519();
    let peer_id = PeerId::from(local_key.public());
    let peer_id_str = peer_id.to_string();

    let mut swarm = build_swarm(local_key)?;

    let listen_addr: Multiaddr = format!("/ip4/0.0.0.0/tcp/{}", args.p2p_port).parse()?;
    swarm.listen_on(listen_addr)?;

    if let Some(addr) = args.dial {
        swarm.dial(addr)?;
    }

    let (outbound, _) = broadcast::channel(256);
    let (inbound, inbound_rx) = mpsc::channel(256);

    let state = AppState {
        peer_id: peer_id_str.clone(),
        outbound: outbound.clone(),
        inbound: inbound.clone(),
    };

    let ws_addr = SocketAddr::from(([127, 0, 0, 1], args.ws_port));
    let app = Router::new()
        .route("/ws", get(ws_handler))
        .with_state(state.clone());

    info!("Backend WS listening on ws://{}", ws_addr);

    let ws_task = tokio::spawn(async move {
        if let Err(err) = axum::Server::bind(&ws_addr)
            .serve(app.into_make_service())
            .await
        {
            warn!("WebSocket server exited: {err}");
        }
    });

    let p2p_task = tokio::spawn(async move {
        run_p2p(swarm, args.room, peer_id, outbound, inbound_rx).await;
    });

    select! {
        _ = ws_task => {},
        _ = p2p_task => {},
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
    };
    let _ = sender
        .send(Message::Text(serde_json::to_string(&hello).unwrap_or_default()))
        .await;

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
    mut swarm: Swarm<AppBehaviour>,
    room: String,
    local_peer_id: PeerId,
    outbound: broadcast::Sender<ServerMessage>,
    mut inbound: mpsc::Receiver<ClientMessage>,
) {
    let topic = gossipsub::IdentTopic::new(room);
    if let Err(err) = swarm.behaviour_mut().gossipsub.subscribe(&topic) {
        warn!("Failed to subscribe to topic: {err}");
    }

    let local_peer_id_str = local_peer_id.to_string();

    loop {
        select! {
            event = swarm.select_next_some() => {
                match event {
                    SwarmEvent::Behaviour(AppEvent::Gossipsub(gossipsub::Event::Message { message, .. })) => {
                        if let Ok(msg) = serde_json::from_slice::<ServerMessage>(&message.data) {
                            if let ServerMessage::Cursor { peer_id, .. } = &msg {
                                if peer_id == &local_peer_id_str {
                                    continue;
                                }
                            }
                            let _ = outbound.send(msg);
                        }
                    }
                    SwarmEvent::Behaviour(AppEvent::Mdns(mdns::Event::Discovered(list))) => {
                        for (peer_id, _) in list {
                            swarm.behaviour_mut().gossipsub.add_explicit_peer(&peer_id);
                        }
                    }
                    SwarmEvent::Behaviour(AppEvent::Mdns(mdns::Event::Expired(list))) => {
                        for (peer_id, _) in list {
                            swarm.behaviour_mut().gossipsub.remove_explicit_peer(&peer_id);
                        }
                    }
                    SwarmEvent::NewListenAddr { address, .. } => {
                        info!("Listening on {address}");
                    }
                    _ => {}
                }
            }
            Some(client_msg) = inbound.recv() => {
                match client_msg {
                    ClientMessage::Cursor { x, y } => {
                        let msg = ServerMessage::Cursor {
                            peer_id: local_peer_id_str.clone(),
                            x,
                            y,
                            ts: now_millis(),
                        };
                        if let Ok(payload) = serde_json::to_vec(&msg) {
                            if let Err(err) = swarm.behaviour_mut().gossipsub.publish(topic.clone(), payload) {
                                warn!("Failed to publish cursor: {err}");
                            }
                        }
                        let _ = outbound.send(msg);
                    }
                    ClientMessage::Ping => {}
                }
            }
        }
    }
}

fn build_swarm(local_key: identity::Keypair) -> Result<Swarm<AppBehaviour>, AnyError> {
    let gossipsub_config = gossipsub::ConfigBuilder::default()
        .heartbeat_interval(std::time::Duration::from_secs(1))
        .validation_mode(gossipsub::ValidationMode::Permissive)
        .build()?;

    let gossipsub = gossipsub::Behaviour::new(
        gossipsub::MessageAuthenticity::Signed(local_key.clone()),
        gossipsub_config,
    )?;

    let mut swarm = libp2p::SwarmBuilder::with_existing_identity(local_key)
        .with_tokio()
        .with_tcp(
            tcp::Config::default().nodelay(true),
            noise::Config::new,
            yamux::Config::default,
        )?
        .with_behaviour(move |key| {
            let peer_id = PeerId::from(key.public());
            let mdns = mdns::tokio::Behaviour::new(mdns::Config::default(), peer_id)
                .map_err(|err| Box::new(err) as AnyError)?;
            Ok(AppBehaviour { gossipsub, mdns })
        })?
        .build();

    Ok(swarm)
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
    dial: Option<Multiaddr>,
}

impl Args {
    fn from_env() -> Result<Self, AnyError> {
        let mut p2p_port = 9000;
        let mut ws_port = 3210;
        let mut room = "default".to_string();
        let mut dial = None;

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
                "--dial" => {
                    let value = args.next().ok_or("--dial requires a multiaddr")?;
                    dial = Some(value.parse()?);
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
            dial,
        })
    }
}

fn print_help() {
    println!(
        "fire-moss-backend\n\
         \n\
         Usage:\n\
           backend --p2p-port <port> --ws-port <port> --room <name> [--dial <multiaddr>]\n\
         \n\
         Defaults:\n\
           --p2p-port 9000\n\
           --ws-port 3210\n\
           --room default\n"
    );
}

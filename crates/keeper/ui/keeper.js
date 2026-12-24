// The keeper's own page. Text from others is only ever set as text.

const KEY = 'fire-moss-keeper-key';
const EVERY = 2000;
const GB = 1e9;

const find = (id) => document.getElementById(id);
const content = find('content');
const notice = find('notice');
const summary = find('summary');

let state;
/** The boards as they were last drawn, so that buttons stay while nothing changes. */
const drawn = new Map();

class Refused extends Error {}

async function call(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${localStorage.getItem(KEY) ?? ''}`,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    cache: 'no-store',
  });
  const answer = await response.json();
  if (!response.ok) throw new Refused(answer.error?.message ?? 'That did not work.');
  return answer;
}

/** The address has a code the first time, which is exchanged for the key. */
async function enter() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  if (!code) return;
  history.replaceState(null, '', '/');
  try {
    const { key } = await call('/api/session', { code });
    localStorage.setItem(KEY, key);
  } catch (error) {
    // An old address does no harm in a browser that has the key already.
    if (!localStorage.getItem(KEY)) throw error;
  }
}

function tell(message) {
  notice.textContent = message;
  notice.hidden = !message;
}

/** Does something, then shows what came of it. */
async function act(path, body, control) {
  if (control) control.disabled = true;
  try {
    const answer = await call(path, body);
    tell('');
    return answer;
  } catch (error) {
    tell(error instanceof Refused ? error.message : 'The keeper is not running any more.');
    return undefined;
  } finally {
    if (control) control.disabled = false;
    await refresh();
  }
}

function element(tag, className, text) {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

function button(text, label, onclick, className = '') {
  const made = element('button', `button small ${className}`, text);
  made.type = 'button';
  made.setAttribute('aria-label', label);
  made.onclick = () => onclick(made);
  return made;
}

function size(bytes) {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1000)} KB`;
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function ago(seconds) {
  const past = Math.max(0, Date.now() / 1000 - seconds);
  if (past < 60) return 'just now';
  if (past < 3600) return relative.format(-Math.floor(past / 60), 'minute');
  if (past < 86400) return relative.format(-Math.floor(past / 3600), 'hour');
  return relative.format(-Math.floor(past / 86400), 'day');
}

const list = new Intl.ListFormat('en');
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function describe(board) {
  const files = board.files ? ` with ${count(board.files, 'file', 'files')}` : '';
  const changed = board.changed_at ? `, changed ${ago(board.changed_at)}` : '';
  return `${size(board.bytes)}${files}${changed}`;
}

function present(board) {
  if (board.state === 'stopped') return 'Not kept online. The copy is still here.';
  if (board.state === 'connecting') return 'Connecting';
  if (board.state === 'outdated') return 'Waiting for the new link';
  const here = board.people.length ? `${list.format(board.people)} here now` : 'Nobody else here';
  const others = board.keepers.length ? `, also kept by ${list.format(board.keepers)}` : '';
  return `Online. ${here}${others}`;
}

function drawBoard(board) {
  const title = board.title || 'Untitled board';
  const row = element('li', `board ${board.state}`);
  const light = element('span', 'light');
  light.setAttribute('aria-hidden', 'true');
  const about = element('div', 'about');
  about.append(
    element('strong', '', title),
    element('p', 'soft', present(board)),
    element('p', 'soft', describe(board)),
  );
  if (board.missing) {
    const missing = count(board.missing, 'file is', 'files are');
    about.append(element('p', 'soft', `${missing} still to come from someone who has them.`));
  }
  if (board.nowhere) {
    const lost = count(board.nowhere, 'file', 'files');
    const later =
      board.nowhere === 1
        ? 'It is copied when someone brings it.'
        : 'They are copied when someone brings them.';
    about.append(element('p', 'soft', `Nobody who is here has ${lost}. ${later}`));
  }
  if (board.unused.files) {
    const unused = count(board.unused.files, 'file', 'files');
    const text = `${unused} (${size(board.unused.bytes)}) no longer needed: removed from the board, or part of old moments of its history.`;
    about.append(element('p', 'soft', text));
  }
  for (const problem of board.problems) about.append(element('p', 'problem', problem));

  const actions = element('div', 'actions');
  const path = `/api/boards/${board.id}`;
  if (board.unused.files) {
    actions.append(
      button(`Free ${size(board.unused.bytes)}`, `Delete unused files of ${title}`, (control) =>
        act(`${path}/tidy`, {}, control),
      ),
    );
  }
  if (board.state === 'stopped') {
    actions.append(
      button('Keep online', `Keep ${title} online`, (control) => act(`${path}/keep`, {}, control)),
      button('Delete', `Delete the copy of ${title}`, () => remove(board, title), 'danger'),
    );
  } else {
    actions.append(
      button('Copy link', `Copy the link of ${title}`, (control) => copy(path, control)),
      button('Stop', `Stop keeping ${title} online`, () => stop(board, title)),
    );
  }
  row.append(light, about, actions);
  return row;
}

async function copy(path, control) {
  const answer = await act(`${path}/link`, {});
  if (!answer) return;
  try {
    await navigator.clipboard.writeText(answer.link);
    control.textContent = 'Copied';
    setTimeout(() => (control.textContent = 'Copy link'), 2000);
  } catch {
    tell('Copying was blocked by the browser.');
  }
}

/** Shows a dialog and returns the value of the chosen button. */
function choose(dialog) {
  return new Promise((resolve) => {
    let chosen = '';
    for (const choice of dialog.querySelectorAll('button')) {
      choice.onclick = () => {
        chosen = choice.value;
        dialog.close();
      };
    }
    dialog.onclose = () => resolve(chosen);
    dialog.showModal();
  });
}

async function stop(board, title) {
  find('stop-text').textContent =
    `${title} can then only be opened while someone else has it open. ` +
    `The copy here takes up ${size(board.bytes)}. If you delete it and nobody else has the board, it is gone.`;
  const chosen = await choose(find('stop'));
  if (chosen) await act(`/api/boards/${board.id}/stop`, { delete: chosen === 'delete' });
}

async function remove(board, title) {
  find('delete-text').textContent =
    `This frees ${size(board.bytes)}. If nobody else has ${title}, the board is gone for good.`;
  if (await choose(find('delete'))) await act(`/api/boards/${board.id}/delete`, {});
}

function drawAsk(ask) {
  const box = element('div', 'ask panel');
  const title = ask.title || 'Untitled board';
  const text = element('p', '', `${ask.origin} asks to keep “${title}” online. `);
  const more = 'If you agree, it can add more boards without asking.';
  const actions = element('div', 'actions');
  const answer = (agree) => (control) => act(`/api/asks/${ask.id}`, { agree }, control);
  actions.append(
    button('Keep online', `Keep ${title} online`, answer(true), 'primary'),
    button('No', `Do not keep ${title}`, answer(false)),
  );
  box.append(text, element('p', 'soft', more), actions);
  return box;
}

function drawSite(site) {
  const row = element('li');
  const forget = (control) => act('/api/sites/forget', { origin: site.origin }, control);
  row.append(element('span', '', site.origin), button('Forget', `Forget ${site.origin}`, forget));
  return row;
}

/** Draws only what is different, so that focus and clicks are not lost. */
function drawList(parent, items, id, make) {
  const before = drawn.get(parent) ?? new Map();
  const now = new Map();
  const rows = items.map((item) => {
    const text = JSON.stringify(item) + (item.changed_at ? ago(item.changed_at) : '');
    const known = before.get(item[id]);
    const row = known?.text === text ? known.row : make(item);
    now.set(item[id], { text, row });
    return row;
  });
  drawn.set(parent, now);
  if (rows.length !== parent.children.length || rows.some((row, i) => row !== parent.children[i])) {
    const focused = document.activeElement?.getAttribute('aria-label');
    parent.replaceChildren(...rows);
    if (focused && document.activeElement === document.body) {
      parent.querySelector(`[aria-label="${CSS.escape(focused)}"]`)?.focus();
    }
  }
}

/** Leaves a field alone while someone is typing in it. */
function fill(form, name, value) {
  const field = form.elements[name];
  if (field.dataset.saved === String(value) || document.activeElement === field) return;
  field.value = value;
  field.dataset.saved = value;
}

function draw() {
  const kept = state.boards.filter((board) => board.state !== 'stopped');
  const online = kept.filter((board) => board.state === 'online').length;
  summary.textContent = !kept.length
    ? 'Running, with no boards to keep'
    : online === kept.length
      ? `${count(online, 'board is', 'boards are')} online`
      : `${online} of ${count(kept.length, 'board', 'boards')} online`;

  drawList(find('asks'), state.asks, 'id', drawAsk);
  drawList(find('boards'), state.boards, 'id', drawBoard);
  drawList(find('sites'), state.sites, 'origin', drawSite);
  find('no-boards').hidden = state.boards.length > 0;
  find('sites-row').hidden = state.sites.length === 0;

  const { used, limit } = state.storage;
  const meter = find('used');
  meter.max = limit;
  meter.value = used;
  meter.classList.toggle('full', used >= limit * 0.95);
  find('usage').textContent = `${size(used)} of ${size(limit)} used`;
  fill(find('limit'), 'limit', limit / GB);
  fill(find('name'), 'name', state.name);

  find('pumas').checked = state.pumas.allowed;
  find('pumas-state').textContent = !state.pumas.allowed
    ? 'Turned off.'
    : state.pumas.at
      ? `Running at ${state.pumas.at}.`
      : 'Not running. Start Pumas Library to make text, pictures and speech on boards.';
  find('autostart-row').hidden = state.autostart === null;
  find('autostart').checked = state.autostart === true;

  if (state.unreadable.length && notice.hidden) {
    tell(`These folders could not be read, and were left alone: ${state.unreadable.join(', ')}`);
  }
}

async function refresh() {
  try {
    state = await call('/api/state');
    if (content.hidden) tell('');
    content.hidden = false;
    draw();
  } catch (error) {
    if (error instanceof Refused) {
      content.hidden = true;
      summary.textContent = 'Locked';
      tell(
        'This browser may not see the boards yet. Start Fire Moss Keeper once more, or run “fire-moss-keeper open”, and it opens this page for you.',
      );
    } else {
      summary.textContent = 'Not running';
      if (!content.hidden) content.hidden = true;
      tell('The keeper is not running. Start Fire Moss Keeper on this computer.');
    }
  }
}

find('add').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const answer = await act('/api/boards', { link: form.elements.link.value }, event.submitter);
  if (answer) form.reset();
  if (answer && !answer.new) tell('This board is kept online already.');
};
find('limit').onsubmit = (event) => {
  event.preventDefault();
  const limit = Math.round(event.currentTarget.elements.limit.valueAsNumber * GB);
  void act('/api/settings', { storage_limit: limit }, event.submitter);
};
find('name').onsubmit = (event) => {
  event.preventDefault();
  void act('/api/settings', { name: event.currentTarget.elements.name.value }, event.submitter);
};
for (const setting of ['pumas', 'autostart']) {
  find(setting).onchange = (event) =>
    act('/api/settings', { [setting]: event.currentTarget.checked }, event.currentTarget);
}

try {
  await enter();
} catch {
  // What follows says what to do.
}
await refresh();
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, EVERY));
  if (!document.hidden) await refresh();
}

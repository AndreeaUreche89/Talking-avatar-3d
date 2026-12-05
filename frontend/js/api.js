/** Comunicarea cu serverul FastAPI. Răspunsul /api/chat vine ca NDJSON (o linie JSON per eveniment). */

export async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

export async function postJSON(url, body) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ?? `HTTP ${r.status}`);
  return data;
}

/** Citește fluxul NDJSON și apelează onEvent pentru fiecare eveniment, pe măsură ce sosește. */
export async function streamChat(body, onEvent, signal) {
  const r = await fetch('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal,
  });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  // Bucățile din rețea nu respectă granițele liniilor: o linie JSON poate veni
  // ruptă în două. Păstrăm restul incomplet în `buffer` până sosește '\n'.
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });   // stream: true = caracterele UTF-8 rupte (ă, ș) se completează la bucata următoare
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer));
}

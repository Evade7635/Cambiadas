// Lógica pura (sin Firebase) para poder probarla.
export const ITEMS = { toallas: { name: 'toallas', def: 12 }, sabanas: { name: 'sábanas', def: 21 } };

export function localParts(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { ymd: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

const dayNum = (ymd) => Date.UTC(...ymd.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v)))) / 86400000;

/** Devuelve los ítems a recordar a este miembro ahora mismo. */
export function dueFor(member, items, now) {
  const tz = member.tz || 'Europe/Brussels';
  const { ymd, hour } = localParts(now, tz);
  if (hour < (member.hour ?? 20)) return { ymd, due: [] };
  const due = [];
  for (const key of Object.keys(ITEMS)) {
    const it = items?.[key];
    if (!it?.last) continue;
    const last = typeof it.last.toDate === 'function' ? it.last.toDate() : new Date(it.last);
    const interval = it.interval || ITEMS[key].def;
    const since = dayNum(ymd) - dayNum(localParts(last, tz).ymd);
    if (since >= interval && member.notified?.[key] !== ymd) due.push({ key, late: since - interval });
  }
  return { ymd, due };
}

export function buildMessage(due) {
  const names = due.map((d) => ITEMS[d.key].name);
  const title = `Toca cambiar ${names.length === 2 ? `${names[0]} y ${names[1]}` : `las ${names[0]}`}`;
  const maxLate = Math.max(...due.map((d) => d.late));
  const body = maxLate > 0
    ? `Llevan ${maxLate} ${maxLate === 1 ? 'día' : 'días'} de retraso. Cuando las cambies, pulsa “Cambiadas”.`
    : 'Hoy es el día. Cuando las cambies, pulsa “Cambiadas”.';
  return { title, body };
}

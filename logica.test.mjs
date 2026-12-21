import test from 'node:test';
import assert from 'node:assert/strict';
import { dueFor, buildMessage, localParts } from './logica.mjs';

const items = (tDays, sDays, now) => ({
  toallas: { interval: 12, last: new Date(now - tDays * 864e5) },
  sabanas: { interval: 21, last: new Date(now - sDays * 864e5) },
});
const now = new Date('2026-12-20T19:10:00Z'); // 20:10 en Bruselas
const m = { hour: 20, tz: 'Europe/Brussels', notified: {} };

test('hora local Bruselas', () => assert.deepEqual(localParts(now, 'Europe/Brussels'), { ymd: '2026-12-20', hour: 20 }));
test('antes de la hora: nada', () => assert.equal(dueFor({ ...m, hour: 21 }, items(30, 30, now), now).due.length, 0));
test('el día que toca', () => assert.deepEqual(dueFor(m, items(12, 5, now), now).due, [{ key: 'toallas', late: 0 }]));
test('un día antes: nada', () => assert.equal(dueFor(m, items(11, 20, now), now).due.length, 0));
test('se repite al día siguiente', () => {
  const r = dueFor({ ...m, notified: { toallas: '2026-12-19' } }, items(13, 0, now), now);
  assert.deepEqual(r.due, [{ key: 'toallas', late: 1 }]);
});
test('no se repite el mismo día', () => assert.equal(dueFor({ ...m, notified: { toallas: '2026-12-20' } }, items(13, 0, now), now).due.length, 0));
test('Colombia usa su zona horaria', () => {
  // 19:10Z = 14:10 en Bogotá → aún no son las 20h
  assert.equal(dueFor({ ...m, tz: 'America/Bogota' }, items(20, 30, now), now).due.length, 0);
});
test('mensajes', () => {
  assert.equal(buildMessage([{ key: 'toallas', late: 0 }]).title, 'Toca cambiar las toallas');
  assert.equal(buildMessage([{ key: 'toallas', late: 2 }, { key: 'sabanas', late: 0 }]).title, 'Toca cambiar toallas y sábanas');
  assert.match(buildMessage([{ key: 'sabanas', late: 2 }]).body, /2 días de retraso/);
});

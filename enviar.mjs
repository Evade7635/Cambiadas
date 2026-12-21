// Se ejecuta cada 30 min en GitHub Actions. Envía los recordatorios que tocan.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { dueFor, buildMessage } from './logica.mjs';

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (!sa.project_id) { console.error('Falta el secreto FIREBASE_SERVICE_ACCOUNT'); process.exit(1); }
initializeApp({ credential: cert(sa) });
const db = getFirestore();
const fcm = getMessaging();
const now = new Date();

const DEAD = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);
let sent = 0;

const houses = await db.collection('households').get();
for (const house of houses.docs) {
  const { items, members = {} } = house.data();
  for (const [uid, m] of Object.entries(members)) {
    const tokens = m.tokens || [];
    if (!tokens.length) continue;
    const { ymd, due } = dueFor(m, items, now);
    if (!due.length) continue;

    const { title, body } = buildMessage(due);
    const res = await fcm.sendEachForMulticast({
      tokens,
      data: { title, body, tag: 'cambiadas' },
      webpush: { headers: { Urgency: 'high', TTL: '43200' } },
    });

    const update = {};
    const dead = tokens.filter((_, i) => !res.responses[i].success && DEAD.has(res.responses[i].error?.code));
    if (dead.length) update[`members.${uid}.tokens`] = FieldValue.arrayRemove(...dead);
    if (res.successCount > 0) for (const d of due) update[`members.${uid}.notified.${d.key}`] = ymd;
    if (Object.keys(update).length) await house.ref.update(update);

    sent += res.successCount;
    console.log(`${house.id.slice(0, 4)}… ${m.name}: ${title} → ${res.successCount} ok, ${res.failureCount} fallos`);
  }
}
console.log(`Listo. ${sent} notificaciones enviadas.`);

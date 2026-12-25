// Diva's own case of 24.12 14:54, exactly (task 5523b72b): paid and marked by hand in Booster, the portal does not know the
// phone, status x2_sketch_review. "היי" → "שליחת חומרים" (the button, as the menu under "היי" offers it) → a picture.
//   node sandbox/real/diva-case.mjs [--status x2_sketch_review] [--portal]     → out/diva-case.json
import { finish, has, lizi, press, say, scene, sequence, step, tap } from './kit.mjs';
const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const status = arg('--status', 'x2_sketch_review');
const portal = process.argv.includes('--portal');

sequence(`diva-${status}${portal ? '-portal' : ''}`);
await scene({ status, paid: 'hand', portal });
const hi = await say('1. "היי"', 'היי', { paid: true });
const btns = hi.wa.flatMap((w) => w.buttons);
console.info('   buttons under "היי":', btns.join(' · ') || '(none)');
// Every place "שליחת חומרים" can come from: the menu under the status (x2m:materials) or the one under "התשלום התקבל" (x2p:add).
const mat = btns.find((b) => /שליחת חומרים/.test(b));
if (!mat) console.info('   NO "שליחת חומרים" button under "היי" in this status');
const [id, title] = (mat ?? 'x2m:materials|שליחת חומרים').split('|');
const m2 = await press(`2. "${title}" (${id})`, id, title, { paid: true });
await step('3. תמונה בלי כיתוב', lizi.addMedia('image'), { paid: true, note: 'photo with no caption' });
await finish(`diva-${status}${portal ? '-portal' : ''}`);

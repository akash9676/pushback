// A realistic, made-up 2-year credit card export (Chase-style CSV: purchases are negative).
// It ends a couple of days before "today" so upcoming renewals look real.
import { dayToISO, parseStatement } from './statement.js';

function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mdy(day) {
  const [y, m, d] = dayToISO(day).split('-');
  return `${m}/${d}/${y}`;
}

export function sampleCSV(todayDay = Math.floor(Date.now() / 86400000)) {
  const r = rng(20261203);
  const end = todayDay - 2;
  const start = end - 729;
  const rows = [];
  const add = (day, desc, amount, type = 'Sale', category = 'Shopping') => {
    if (day < start || day > end) return;
    rows.push({ day, desc, amount, type, category });
  };
  const monthly = (desc, startDay, endDay, priceFn, category, jitter = 1) => {
    const days = [];
    for (let d = startDay, i = 0; d <= endDay; d += 30 + ((i % 3 === 0) ? 1 : 0), i++) {
      const day = d + Math.floor(r() * jitter);
      add(day, desc, -priceFn(i, d), 'Sale', category);
      days.push(day);
    }
    return days;
  };

  // Subscriptions
  monthly('NETFLIX.COM 866-579-7172 CA', start + 3, end, (i, d) => (d < end - 300 ? 15.49 : 17.99), 'Bills & Utilities');
  const spotify = monthly('Spotify USA 877-778-1161 NY', start + 9, end, (i, d) => (d < end - 220 ? 10.99 : 11.99), 'Entertainment');
  const dupDay = spotify[spotify.length - 4];
  add(dupDay + 1, 'Spotify USA 877-778-1161 NY', -11.99); // double charge
  monthly('APPLE.COM/BILL 866-712-7753 CA', start + 12, end, () => 2.99, 'Shopping');
  monthly('APPLE.COM/BILL 866-712-7753 CA', start + 140, end, () => 9.99, 'Shopping');
  monthly('DISNEY PLUS 888-905-7888 CA', start + 40, end, (i, d) => (d < end - 80 ? 13.99 : 15.99), 'Entertainment');
  monthly('HULU 877-8244858 CA', start + 5, start + 420, () => 7.99, 'Entertainment'); // stopped
  monthly('ADOBE *ADOBE 408-536-6000 CA', start + 200, end, () => 22.99, 'Shopping');
  monthly('OPENAI *CHATGPT SUBSCR OPENAI.COM CA', start + 330, end, () => 20.0, 'Shopping');
  monthly('PLANET FITNESS 844-880-7180 NH', start + 15, end, () => 15.0, 'Health & Wellness');
  add(start + 75, 'PLANET FITNESS ANNUAL FEE NH', -49.0, 'Sale', 'Health & Wellness');
  add(start + 75 + 365, 'PLANET FITNESS ANNUAL FEE NH', -49.0, 'Sale', 'Health & Wellness');
  // Trial that turned paid
  add(end - 160, 'Audible*2K4LM93 Amzn.com/bill NJ', -0.99, 'Sale', 'Entertainment');
  monthly('Audible*7T1QX20 Amzn.com/bill NJ', end - 130, end, () => 14.95, 'Entertainment');
  // Intro price ended
  monthly('NYTIMES*NYTIMES.COM 800-698-4637 NY', start + 60, end, (i, d) => (d < end - 250 ? 4.0 : 25.0), 'Shopping');
  // Yearly plans
  add(end - 340, 'AMAZON PRIME*2K4LM93 Amzn.com/bill WA', -139.0);
  add(end - 340 - 365, 'AMAZON PRIME*8RT2J11 Amzn.com/bill WA', -139.0);
  add(end - 335, 'NAMECHEAP.COM 323-375-2822 AZ', -15.88);
  add(end - 335 - 366, 'NAMECHEAP.COM 323-375-2822 AZ', -14.98);
  add(end - 20, 'NORTON *AP1234567 844-488-4540 AZ', -109.99);
  // Unknown local subscription
  monthly('SQ *RIVERSIDE YOGA STUDIO', start + 410, end, () => 89.0, 'Health & Wellness', 2);
  // Bills
  monthly('COMCAST CALIFORNIA 800-266-2278 CA', start + 18, end, (i, d) => (d < end - 360 ? 79.99 : 94.99), 'Bills & Utilities');
  monthly('VERIZON WRLS P2007-01 800-922-0204', start + 22, end, () => 85 + Math.round(r() * 300) / 100, 'Bills & Utilities');
  monthly('PGANDE WEB ONLINE 800-743-5000 CA', start + 25, end, (i) => Math.round((90 + 60 * Math.sin(i / 1.9) + r() * 25) * 100) / 100, 'Bills & Utilities');
  monthly('GEICO *AUTO 800-841-3000 DC', start + 8, end, (i, d) => (d < end - 180 ? 128.4 : 141.12), 'Bills & Utilities');

  // Fees
  add(end - 290, 'LATE FEE', -29.0, 'Fee', 'Fees & Adjustments');
  add(end - 95, 'FOREIGN TRANSACTION FEE', -1.86, 'Fee', 'Fees & Adjustments');
  add(end - 93, 'FOREIGN TRANSACTION FEE', -0.95, 'Fee', 'Fees & Adjustments');
  add(end - 150, 'PURCHASE INTEREST CHARGE', -18.42, 'Fee', 'Fees & Adjustments');

  // Everyday noise
  const everyday = [
    ['TRADER JOE S #123 SAN JOSE CA', 30, 90, 'Groceries'], ['WHOLEFDS SJC 10234', 20, 120, 'Groceries'],
    ['SHELL OIL 57444 SAN JOSE CA', 35, 65, 'Gas'], ['STARBUCKS STORE 05832', 4, 9, 'Food & Drink'],
    ['AMZN Mktp US*2K4LM93', 8, 140, 'Shopping'], ['UBER *TRIP HELP.UBER.COM CA', 9, 38, 'Travel'],
    ['CHIPOTLE 1123', 11, 19, 'Food & Drink'], ['TARGET 00012345', 15, 110, 'Shopping'],
    ['DOORDASH*THAI BASIL', 22, 48, 'Food & Drink'], ['CVS/PHARMACY #09812', 6, 45, 'Health & Wellness'],
  ];
  for (let d = start; d <= end; d++) {
    const n = r() < 0.55 ? 1 : r() < 0.4 ? 2 : 0;
    for (let k = 0; k < n; k++) {
      const [desc, lo, hi, cat] = everyday[Math.floor(r() * everyday.length)];
      add(d, desc, -Math.round((lo + r() * (hi - lo)) * 100) / 100, 'Sale', cat);
    }
  }
  // Card payments (incoming)
  for (let d = start + 27; d <= end; d += 30) add(d, 'Payment Thank You-Mobile', Math.round((1200 + r() * 900) * 100) / 100, 'Payment', '');
  add(end - 60, 'AMZN Mktp US Refund', 23.5, 'Return', 'Shopping');

  rows.sort((a, b) => b.day - a.day);
  const lines = ['Transaction Date,Post Date,Description,Category,Type,Amount,Memo'];
  for (const x of rows) {
    const desc = /[,"]/.test(x.desc) ? `"${x.desc.replace(/"/g, '""')}"` : x.desc;
    lines.push([mdy(x.day), mdy(x.day + 1), desc, x.category, x.type, x.amount.toFixed(2), ''].join(','));
  }
  return lines.join('\n');
}

/**
 * Demo bank: two linked accounts as a bank API would return them. The credit card carries the
 * classic forgotten subscriptions; the business card carries a multi-account AI setup
 * (two Claude Max plans, two ChatGPT logins, Cursor with sales tax, OpenRouter credits).
 */
export function sampleAccounts(todayDay = Math.floor(Date.now() / 86400000)) {
  const end = todayDay - 2;
  const card = parseStatement(sampleCSV(todayDay), 'demo.csv').transactions;
  const ai = [];
  const r = rng(424242);
  const series = (desc, from, amount, every = 30.44) => {
    for (let i = 0, d = from; d <= end; i++, d = from + Math.round(i * every)) ai.push({ day: d, desc, amount: typeof amount === 'function' ? amount(i) : amount });
  };
  series('CLAUDE.AI SUBSCRIPTION ANTHROPIC.COM CA', end - 420, 200);
  series('CLAUDE.AI SUBSCRIPTION ANTHROPIC.COM CA', end - 128, 200);
  series('OPENAI *CHATGPT SUBSCR OPENAI.COM CA', end - 250, 200);
  series('CURSOR, AI POWERED IDE CURSOR.COM NY', end - 300, 21.65);
  series('OPENROUTER, INC OPENROUTER.AI', end - 200, () => Math.round((25 + r() * 60) * 100) / 100, 17);
  series('GITHUB, INC. GITHUB.COM CA', end - 700, (i) => (i < 9 ? 4 : 39));
  for (let d = end - 700; d <= end; d += 30) ai.push({ day: d, desc: 'AUTOPAY PAYMENT RECEIVED', amount: -800 });
  const toTx = (list, prefix) => list.filter((t) => t.day <= end).map((t, i) => ({
    id: `${prefix}-${t.day}-${i}`, date: dayToISO(t.day), desc: t.desc, amount: Math.round(t.amount * 100) / 100,
  }));
  return [
    { id: 'demo-sapphire', name: 'Sapphire Preferred', institution: 'Demo Bank', mask: '4242', type: 'credit', balance: 1843.12, transactions: toTx(card, 'sp') },
    { id: 'demo-business', name: 'Business Platinum', institution: 'Demo Bank', mask: '1005', type: 'credit', balance: 912.4, transactions: toTx(ai, 'bp') },
  ];
}

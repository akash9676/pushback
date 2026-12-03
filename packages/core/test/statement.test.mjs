import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStatement, parseAmount, parseDateParts, parseTextStatement, parseOFX, mergeTransactions, detectDateOrder } from '../src/statement.js';

const out = (r) => r.transactions.filter((t) => t.amount > 0);

test('amounts in every common format', () => {
  assert.equal(parseAmount('$1,234.56'), 1234.56);
  assert.equal(parseAmount('(12.00)'), -12);
  assert.equal(parseAmount('-12.00'), -12);
  assert.equal(parseAmount('12.00-'), -12);
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('12,50'), 12.5);
  assert.equal(parseAmount('12.00 CR'), -12);
  assert.equal(parseAmount('-$5.99'), -5.99);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount(''), null);
});

test('dates: ISO, US, EU, month names, no year', () => {
  assert.deepEqual(parseDateParts('2026-03-14'), { y: 2026, m: 3, d: 14 });
  assert.deepEqual(parseDateParts('03/14/2026'), { y: 2026, m: 3, d: 14 });
  assert.deepEqual(parseDateParts('14/03/2026', 'DMY'), { y: 2026, m: 3, d: 14 });
  assert.deepEqual(parseDateParts('Mar 14, 2026'), { y: 2026, m: 3, d: 14 });
  assert.deepEqual(parseDateParts('14 Mar 2026'), { y: 2026, m: 3, d: 14 });
  assert.deepEqual(parseDateParts('03/14'), { y: null, m: 3, d: 14 });
  assert.equal(detectDateOrder(['01/02/2026', '25/02/2026']), 'DMY');
  assert.equal(detectDateOrder(['01/02/2026', '02/25/2026']), 'MDY');
});

test('Chase credit card CSV (purchases negative, Type column)', () => {
  const csv = `Transaction Date,Post Date,Description,Category,Type,Amount,Memo
11/05/2026,11/06/2026,NETFLIX.COM,Entertainment,Sale,-17.99,
11/04/2026,11/04/2026,Payment Thank You-Mobile,,Payment,500.00,
10/05/2026,10/06/2026,NETFLIX.COM,Entertainment,Sale,-17.99,`;
  const r = parseStatement(csv, 'Chase1234_Activity.CSV');
  assert.equal(r.transactions.length, 3);
  assert.deepEqual(out(r).map((t) => t.amount), [17.99, 17.99]);
  assert.equal(r.transactions.find((t) => /Payment/.test(t.desc)).amount, -500);
});

test('Amex CSV (charges positive, payments negative)', () => {
  const csv = `Date,Description,Amount
11/05/2026,SPOTIFY USA,11.99
11/02/2026,AUTOPAY PAYMENT - THANK YOU,-820.11
10/05/2026,SPOTIFY USA,11.99
10/02/2026,AUTOPAY PAYMENT - THANK YOU,-640.00
09/05/2026,SPOTIFY USA,11.99`;
  const r = parseStatement(csv, 'activity.csv');
  assert.deepEqual(out(r).map((t) => t.amount), [11.99, 11.99, 11.99]);
});

test('Capital One CSV (separate Debit / Credit columns)', () => {
  const csv = `Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
2026-11-05,2026-11-06,4417,HULU 877-8244858 CA,Entertainment,7.99,
2026-11-03,2026-11-03,4417,CAPITAL ONE MOBILE PYMT,Payment/Credit,,250.00`;
  const r = parseStatement(csv, 'transactions.csv');
  assert.equal(out(r).length, 1);
  assert.equal(out(r)[0].amount, 7.99);
  assert.equal(r.transactions.find((t) => /PYMT/.test(t.desc)).amount, -250);
});

test('Wells Fargo CSV with no header row', () => {
  const csv = `"11/05/2026","-15.49","*","","PURCHASE AUTHORIZED ON 11/04 NETFLIX.COM CA S38630"
"11/03/2026","2500.00","*","","DIRECT DEP ACME CORP PAYROLL"
"10/05/2026","-15.49","*","","PURCHASE AUTHORIZED ON 10/04 NETFLIX.COM CA S38630"
"10/03/2026","2500.00","*","","DIRECT DEP ACME CORP PAYROLL"`;
  const r = parseStatement(csv, 'Checking1.csv');
  assert.equal(r.transactions.length, 4);
  assert.deepEqual(out(r).map((t) => t.amount), [15.49, 15.49]);
});

test('European CSV: semicolons, DMY dates, comma decimals', () => {
  const csv = `Datum;Beschreibung;Betrag
25.10.2026;SPOTIFY AB;-10,99
25.11.2026;SPOTIFY AB;-10,99
01.11.2026;GEHALT;2.500,00`;
  const r = parseStatement(csv, 'umsaetze.csv');
  assert.equal(r.transactions.length, 3);
  assert.equal(r.transactions[0].date, '2026-10-25');
  assert.deepEqual(out(r).map((t) => t.amount), [10.99, 10.99]);
});

test('pasted rows from an online banking page', () => {
  const text = `Nov 5, 2026   NETFLIX.COM 866-579-7172 CA   $17.99
Nov 9, 2026   Spotify USA 877-778-1161 NY   $11.99
Nov 2, 2026   PAYMENT THANK YOU   -$900.00`;
  const r = parseStatement(text, 'pasted.txt');
  assert.equal(r.transactions.length, 3);
  assert.equal(r.transactions.find((t) => /NETFLIX/.test(t.desc)).amount, 17.99);
});

test('PDF-style text without years uses the statement closing date', () => {
  const text = `Statement Closing Date 01/14/2027
12/20  12/21  NETFLIX.COM 866-579-7172 CA   17.99
01/05  01/06  SPOTIFY USA   11.99
01/08  01/08  PAYMENT THANK YOU   1,200.00-`;
  const r = parseTextStatement(text);
  const nf = r.transactions.find((t) => /NETFLIX/.test(t.desc));
  const sp = r.transactions.find((t) => /SPOTIFY/.test(t.desc));
  assert.equal(nf.date, '2026-12-20');
  assert.equal(sp.date, '2027-01-05');
  assert.equal(nf.amount, 17.99);
  assert.ok(r.transactions.find((t) => /PAYMENT/.test(t.desc)).amount < 0);
});

test('lines with a running balance take the transaction amount, not the balance', () => {
  const text = `11/05/2026 NETFLIX.COM 17.99 2,410.55
11/06/2026 SPOTIFY USA 11.99 2,398.56
11/07/2026 PAYROLL DEPOSIT 1,500.00 3,898.56`;
  const r = parseTextStatement(text);
  assert.equal(r.transactions.find((t) => /NETFLIX/.test(t.desc)).amount, 17.99);
});

test('OFX / QFX download', () => {
  const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261105120000<TRNAMT>-17.99<FITID>1<NAME>NETFLIX.COM<MEMO>CA</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261101<TRNAMT>2500.00<FITID>2<NAME>PAYROLL</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const r = parseOFX(ofx);
  assert.equal(r.transactions.length, 2);
  assert.equal(r.transactions.find((t) => /NETFLIX/.test(t.desc)).amount, 17.99);
  assert.equal(r.transactions.find((t) => /PAYROLL/.test(t.desc)).amount, -2500);
});

test('merging overlapping exports drops exact duplicates only', () => {
  const a = [{ day: 1, date: '1970-01-02', desc: 'NETFLIX', amount: 9.99 }];
  const b = [{ day: 1, date: '1970-01-02', desc: 'netflix', amount: 9.99 }, { day: 2, date: '1970-01-03', desc: 'NETFLIX', amount: 9.99 }];
  assert.equal(mergeTransactions([a, b]).length, 2);
});

test('Indian statement text: lakh grouping, Rs./₹, debit and balance columns', () => {
  // Lines as pdf.js rebuilds them from an HDFC-style e-statement: date, narration, ref, value date, withdrawal, balance.
  const text = `HDFC BANK Ltd.   Statement of account
Statement From : 01/09/2026   To : 30/11/2026
Date   Narration   Chq./Ref.No.   Value Dt   Withdrawal Amt.   Deposit Amt.   Closing Balance
02/09/26   NETFLIX ENTERTAINMENT SERVICES   0000412345   02/09/26   649.00   1,24,351.00
05/09/26   SALARY ACME TECH PVT LTD   0000412346   05/09/26   1,50,000.00   2,74,351.00
02/10/26   NETFLIX ENTERTAINMENT SERVICES   0000412399   02/10/26   649.00   2,73,702.00
03/10/26   JIO PREPAID RECHARGE   0000412400   03/10/26   ₹299.00   2,73,403.00
02/11/26   NETFLIX ENTERTAINMENT SERVICES   0000412455   02/11/26   Rs. 649.00   2,72,754.00`;
  const r = parseStatement(text, 'Acct_Statement_XX1234.pdf');
  assert.equal(r.transactions.length, 5);
  const nf = r.transactions.filter((t) => /NETFLIX/.test(t.desc));
  assert.deepEqual(nf.map((t) => t.date), ['2026-09-02', '2026-10-02', '2026-11-02']);
  assert.ok(nf.every((t) => t.amount === 649));
  const sal = r.transactions.find((t) => /SALARY/.test(t.desc));
  assert.equal(Math.abs(sal.amount), 150000);
  assert.match(nf[0].desc, /^NETFLIX ENTERTAINMENT/);
  assert.equal(r.currency, 'INR');
  assert.equal(parseAmount('1,00,000.00'), 100000);
  assert.equal(parseAmount('Rs. 12,34,567.89'), 1234567.89);
});

test('running balance decides which way money went (withdrawal/deposit columns flattened to text)', () => {
  const oldestFirst = `01/09/26   NETFLIX   0000412345   01/09/26   649.00   1,24,351.00
05/09/26   ACME TECH PVT LTD   0000412346   05/09/26   1,50,000.00   2,74,351.00
07/09/26   SPOTIFY INDIA   0000412347   07/09/26   119.00   2,74,232.00
01/10/26   NETFLIX   0000412399   01/10/26   649.00   2,73,583.00`;
  const a = parseTextStatement(oldestFirst).transactions;
  assert.deepEqual(a.map((t) => [t.desc, t.amount]), [['NETFLIX', 649], ['ACME TECH PVT LTD', -150000], ['SPOTIFY INDIA', 119], ['NETFLIX', 649]]);

  const newestFirst = oldestFirst.split('\n').reverse().join('\n');
  const b = parseTextStatement(newestFirst).transactions;
  assert.equal(b.find((t) => /ACME/.test(t.desc)).amount, -150000);
  assert.ok(b.filter((t) => /NETFLIX|SPOTIFY/.test(t.desc)).every((t) => t.amount > 0));

  // A card statement: the balance is what you owe, so charges raise it and the payment lowers it.
  const card = `Nov 02  NETFLIX.COM  17.99  517.99
Nov 05  SPOTIFY  11.99  529.98
Nov 09  AMAZON MKTP  40.00  569.98
Nov 12  ONLINE PAYMENT  500.00  69.98
Nov 15  HULU  9.99  79.97
Closing date 11/30/2026`;
  const c = parseTextStatement(card).transactions;
  assert.equal(c.find((t) => /NETFLIX/.test(t.desc)).amount, 17.99);
  assert.equal(c.find((t) => /HULU/.test(t.desc)).amount, 9.99);
  assert.equal(c.find((t) => /PAYMENT/.test(t.desc)).amount, -500);
});

test('payment-rail prefixes from India and Europe are not part of the merchant', async () => {
  const { cleanDescriptor } = await import('../src/merchants.js');
  const names = ['UPI-JIO PREPAID RECHARGE', 'UPI/412345678901/NETFLIX/netflix@icici', 'ACH D- BSE LTD-ZERODHA', 'BIL/ONL/000123/AIRTEL', 'SEPA-LASTSCHRIFT NETFLIX INTERNATIONAL B.V.', 'KARTENZAHLUNG SPOTIFY AB']
    .map((d) => cleanDescriptor(d).text);
  assert.deepEqual(names.map((n) => n.split(' ')[0]), ['JIO', 'NETFLIX', 'BSE', 'AIRTEL', 'NETFLIX', 'SPOTIFY']);
});

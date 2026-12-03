// Escalation letters. Plain text, ready to paste into an email, a bank's secure message, or print and mail.
// These cite US federal rules. They are templates, not legal advice.
import { dayToISO, toDay } from './statement.js';
import { formatMoney } from './money.js';

// Letters quote amounts in the currency the charge was made in.
let letterCurrency = 'USD';
const money = (n) => formatMoney(Number(n || 0), letterCurrency);
const fmtDate = (iso) => {
  if (!iso) return '[date]';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
};
const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return dayToISO(toDay(y, m, d) + n);
};

export const LETTERS = [
  {
    id: 'cancel', title: 'Cancel request', to: 'To the company',
    when: 'Send first, or when the website hides the cancel button. Email gives you a timestamped record.',
  },
  {
    id: 'stop', title: 'Stop payment', to: 'To your bank (debit card or bank account)',
    when: 'When the company keeps charging your debit card or bank account after you cancel.',
  },
  {
    id: 'dispute', title: 'Card dispute', to: 'To your credit card issuer',
    when: 'When you were charged after cancelling, double-charged, or charged for a trial you cancelled.',
  },
  {
    id: 'refund', title: 'Refund request', to: 'To the company',
    when: 'For a renewal or charge you did not expect. Many companies refund recent renewals when asked.',
  },
];

/**
 * @param {string} kind one of LETTERS ids
 * @param {object} ctx { item, profile:{name,email,last4,address}, log:{date,method,confirmation}, todayISO, badCharges:[{date,amount}] }
 */
export function buildLetter(kind, ctx) {
  const { item, profile = {}, log = {}, todayISO } = ctx;
  letterCurrency = item.currency || 'USD';
  const name = profile.name || '[Your full name]';
  const email = profile.email || '[email on the account]';
  const last4 = profile.last4 ? profile.last4 : '[last 4 digits]';
  const merchant = item.name.replace(/ · \$[\d.]+$/, '');
  const descriptor = item.sample || merchant;
  const cancelDate = log.date ? fmtDate(log.date) : null;
  const conf = log.confirmation ? ` (confirmation number ${log.confirmation})` : '';
  const bad = (ctx.badCharges && ctx.badCharges.length ? ctx.badCharges : item.charges.slice(-1)).map((c) => `  • ${fmtDate(c.date)}: ${money(c.amount)}, shown as "${c.desc || descriptor}"`).join('\n');
  const badTotal = money((ctx.badCharges && ctx.badCharges.length ? ctx.badCharges : item.charges.slice(-1)).reduce((s, c) => s + c.amount, 0));
  const today = fmtDate(todayISO);

  if (kind === 'cancel') {
    return {
      subject: `Cancel my ${merchant} subscription and stop all future charges`,
      body: `${today}

To ${merchant} customer support,

Please cancel my ${merchant} subscription, effective immediately, and stop all future charges.

Account email: ${email}
Payment card ending in: ${last4}
Recurring charge: ${money(item.amount)}${item.cadence ? ' ' + item.cadence.label.toLowerCase() : ''}, shown on my statement as "${descriptor}"

Please do not offer a discount or a pause. I want the subscription cancelled.

Please reply in writing to confirm:
  1. the date the cancellation took effect, and
  2. that no further charges will be made.

Federal law (the Restore Online Shoppers' Confidence Act, 15 U.S.C. § 8403) requires sellers of online subscriptions to provide a simple way to stop recurring charges. Many states have automatic-renewal laws with similar requirements. I am keeping a copy of this message as my record of cancellation. If I am charged again, I will dispute the charge with my card issuer.

Thank you,
${name}`,
    };
  }

  if (kind === 'stop') {
    return {
      subject: `Stop payment: recurring charges from ${merchant} on card ending ${last4}`,
      body: `${today}

To [Bank name],

I am asking you to stop all future recurring payments to ${merchant} from my account.

Account holder: ${name}
Card / account ending in: ${last4}
Merchant as it appears on my statement: "${descriptor}"
Amount: about ${money(item.amount)}${item.cadence ? ', ' + item.cadence.label.toLowerCase() : ''}
${cancelDate ? `I cancelled with ${merchant} on ${cancelDate}${conf}.\n` : ''}
I have withdrawn my authorization for these payments. Under Regulation E (12 C.F.R. § 1005.10(c)), I may stop payment of a preauthorized electronic fund transfer by notifying you at least three business days before the transfer is scheduled. Please treat this letter as that notice and as written confirmation of any phone request I made.

${ctx.badCharges && ctx.badCharges.length ? `The following charges were made after I withdrew my authorization. I am disputing them as unauthorized transfers under 12 C.F.R. § 1005.11 and ask that they be investigated and credited back:\n${bad}\n\n` : ''}Please confirm in writing that the stop payment is in place.

Sincerely,
${name}
${email}`,
    };
  }

  if (kind === 'dispute') {
    const first = (ctx.badCharges && ctx.badCharges[0]) || item.charges[item.charges.length - 1];
    const deadline = first ? fmtDate(addDays(first.date, 60 + 30)) : '[date]';
    return {
      subject: `Billing error dispute: ${merchant}, card ending ${last4}`,
      deadline: `Send this soon. Under the Fair Credit Billing Act your written notice must reach the issuer within 60 days of the statement that first showed the charge. For this charge that is probably around ${deadline}. Check your statement's closing date to be sure.`,
      body: `${today}

To [Card issuer] — Billing Inquiries / Disputes
[Billing-error address printed on your statement]

Re: Billing error dispute, account ending in ${last4}

I am writing to dispute the following charge${ctx.badCharges && ctx.badCharges.length > 1 ? 's' : ''} as a billing error under the Fair Credit Billing Act (15 U.S.C. § 1666):

${bad}
Total disputed: ${badTotal}

Reason: ${cancelDate
        ? `I cancelled my ${merchant} subscription on ${cancelDate}${conf}. These charges were made after the cancellation and were not authorized.`
        : item.duplicates && item.duplicates.length
          ? `I was charged twice for the same ${merchant} billing period. Only one charge was authorized.`
          : `This charge is for a ${merchant} subscription I did not authorize or had already cancelled.`}

I contacted ${merchant} on [date] to ask for a refund, and it was not resolved.

Please investigate, credit the disputed amount to my account, and remove any related finance charges. Enclosed / attached: ${cancelDate ? 'my cancellation confirmation, ' : ''}a copy of the statement with the charge marked.

Please also block future charges from this merchant on my card.

Sincerely,
${name}
${email}`,
    };
  }

  // refund
  const lastCharge = (ctx.badCharges && ctx.badCharges[0]) || item.charges[item.charges.length - 1];
  return {
    subject: `Refund request: ${merchant} charge of ${money(lastCharge.amount)} on ${fmtDate(lastCharge.date)}`,
    body: `${today}

Hello ${merchant} support,

On ${fmtDate(lastCharge.date)} I was charged ${money(lastCharge.amount)} ("${lastCharge.desc || descriptor}") to my card ending in ${last4}. I did not intend to renew and have not used the service since the renewal.

Please cancel the subscription and refund this charge to my original payment method. My account email is ${email}.

Please confirm the cancellation and the refund in writing.

Thank you,
${name}`,
  };
}

/** A short phone script for fee refunds and price-hike pushback. */
export function phoneScript(kind, { name, amount, date, newPrice, oldPrice, currency = 'USD' } = {}) {
  letterCurrency = currency;
  if (kind === 'fee') {
    return `"Hi, I noticed a ${name ? name.toLowerCase() : 'fee'} of ${money(amount)} on ${date ? fmtDate(date) : 'my statement'}. I've been a customer for a while and I'd like to ask for a one-time courtesy refund. Can you take care of that today?"

If they say no: "I understand. Is there someone else who can approve it? I'm reviewing which accounts to keep."`;
  }
  return `"Hi, my price went from ${money(oldPrice)} to ${money(newPrice)}. I'd like to stay, but I'm about to cancel because of the increase. What can you do on the price?"

If they offer nothing: "Okay, please cancel it then." Many companies make a retention offer at this point. If they don't, you've just cancelled.`;
}

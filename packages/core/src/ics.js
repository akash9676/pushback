// Calendar reminders (.ics): works with Google Calendar, Apple Calendar and Outlook, with no account or notifications needed.
import { dayToISO } from './statement.js';

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const ymd = (iso) => iso.replace(/-/g, '');

/**
 * @param {Array<{uid:string, day:number, title:string, description:string, alarmDaysBefore?:number}>} events
 */
export function buildICS(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Pushback//Subscription reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const e of events) {
    const start = dayToISO(e.day);
    const end = dayToISO(e.day + 1);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}@pushback.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(start)}`,
      `DTEND;VALUE=DATE:${ymd(end)}`,
      `SUMMARY:${esc(e.title)}`,
      `DESCRIPTION:${esc(e.description)}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(e.title)}`,
      `TRIGGER:-P${e.alarmDaysBefore ?? 2}D`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  // RFC 5545 wants CRLF and lines folded at 75 octets.
  return lines.map(fold).join('\r\n') + '\r\n';
}

function fold(line) {
  if (line.length <= 74) return line;
  const out = [];
  let rest = line;
  out.push(rest.slice(0, 74));
  rest = rest.slice(74);
  while (rest.length) { out.push(' ' + rest.slice(0, 73)); rest = rest.slice(73); }
  return out.join('\r\n');
}

/** A Google Calendar "add event" link for people who don't want to download a file. */
export function googleCalendarLink({ day, title, description }) {
  const s = dayToISO(day).replace(/-/g, '');
  const e = dayToISO(day + 1).replace(/-/g, '');
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) +
    '&dates=' + s + '/' + e + '&details=' + encodeURIComponent(description);
}

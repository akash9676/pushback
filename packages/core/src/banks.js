// How to get a statement file out of common banks. Menus move around, so steps stay general
// and always name the words to look for ("Download", "Export").
export const BANKS = [
  { id: 'chase', name: 'Chase', steps: ['Sign in at chase.com on a computer.', 'Open the card or account → click the download icon above the transactions.', 'Pick "Spreadsheet (Excel, CSV)" and the longest date range offered.'] },
  { id: 'bofa', name: 'Bank of America', steps: ['Sign in on bankofamerica.com.', 'Open the account → "Download" (above the transactions list).', 'Choose "Microsoft Excel" (a CSV file) and a date range.'] },
  { id: 'wells', name: 'Wells Fargo', steps: ['Sign in on wellsfargo.com.', 'Account activity → "Download Account Activity".', 'Choose "Comma Delimited" and a date range.'] },
  { id: 'capone', name: 'Capital One', steps: ['Sign in on capitalone.com.', 'Open the card → "View More Transactions" → "Download Transactions".', 'Choose CSV and a date range.'] },
  { id: 'citi', name: 'Citi', steps: ['Sign in on citi.com.', 'Open the card → the download icon above transactions.', 'Choose CSV and the time period.'] },
  { id: 'amex', name: 'American Express', steps: ['Sign in on americanexpress.com.', 'Statements & Activity → the download icon.', 'Choose CSV. Repeat for older statement periods if needed.'] },
  { id: 'discover', name: 'Discover', steps: ['Sign in on discover.com.', 'Activity & Statements → "Search Transactions" → set a date range.', 'Click "Download" → CSV.'] },
  { id: 'usbank', name: 'U.S. Bank', steps: ['Sign in on usbank.com.', 'Open the account → "Download transactions".', 'Choose CSV and a date range.'] },
  { id: 'apple', name: 'Apple Card', steps: ['On iPhone: Wallet → Apple Card → Card Balance.', 'Open a monthly statement → "Export Transactions".', 'Choose CSV. Repeat for each month you want.'] },
  { id: 'paypal', name: 'PayPal', steps: ['Sign in on paypal.com.', 'Activity → "Statements" → "Activity download" (or "Download").', 'Choose CSV and a date range.'] },
  { id: 'monzo', name: 'Monzo (UK)', steps: ['In the app: tap your account → scroll to "Export transactions" (or Statements).', 'Choose CSV and a date range.'] },
  { id: 'revolut', name: 'Revolut', steps: ['In the app: Accounts → "Statement".', 'Choose Excel/CSV or PDF and a period.'] },
  { id: 'other', name: 'Any other bank', steps: ['On the bank website, open the account with the charges.', 'Look for "Download", "Export", or "Statements".', 'Pick CSV or Excel if offered. If only PDF statements exist, use those. Pushback reads text-based PDFs.', 'Get 12 months or more so yearly renewals show up.'] },
];

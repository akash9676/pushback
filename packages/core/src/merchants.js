// Known subscription merchants: how they appear on statements, and how to get out.
//
// diff: 'easy'   = cancel online in a few clicks
//       'medium' = several screens, retention offers, or it depends on where you signed up
//       'hard'   = phone/chat/in-person only, fees, or a documented history of making it difficult
// url:  only set when we're confident it's the official page. Otherwise the app builds a
//       search link for "how to cancel <name>" so we never send people to a wrong page.

export const CATEGORIES = {
  video: 'Video streaming',
  music: 'Music & audio',
  software: 'Software & cloud',
  ai: 'AI tools',
  news: 'News & reading',
  fitness: 'Fitness & wellness',
  food: 'Food & delivery',
  shopping: 'Shopping memberships',
  gaming: 'Gaming',
  dating: 'Dating',
  security: 'Security & VPN',
  telecom: 'Phone, TV & internet',
  learning: 'Learning',
  creator: 'Creators & communities',
  home: 'Home & car',
  store: 'App store billing',
  utilities: 'Utilities',
  insurance: 'Insurance',
};

const APPLE_NOTE = 'If you signed up in an iPhone app, the charge shows as APPLE.COM/BILL and you cancel in Apple settings instead.';
const GOOGLE_NOTE = 'If you signed up in an Android app, cancel in Google Play subscriptions instead.';

export const MERCHANTS = [
  // ---- App stores and payment platforms (they bill for many different subscriptions)
  { id: 'apple', name: 'Apple App Store', cat: 'store', re: /APPLE\.COM\/BILL|APPLE\.COM BILL|ITUNES\.COM|APL\*\s?ITUNES|APPLE ONE/, multi: true,
    url: 'https://apps.apple.com/account/subscriptions', diff: 'easy',
    steps: ['On iPhone: Settings → tap your name → Subscriptions.', 'Or open the link and sign in with your Apple Account.', 'Pick the subscription → Cancel Subscription.'],
    note: 'APPLE.COM/BILL can be many different apps. Match the amounts here against the list in your Apple subscriptions.' },
  { id: 'googleplay', name: 'Google Play', cat: 'store', re: /GOOGLE \*(?!YOUTUBE|GOOGLE ONE|GSUITE|WORKSPACE|CLOUD|ADS|FI\b|STORAGE|GEMINI|AI PRO)|GOOGLE PLAY|GOOGLE\*PLAY/, multi: true,
    url: 'https://play.google.com/store/account/subscriptions', diff: 'easy',
    steps: ['Open the link (or Play Store app → profile icon → Payments & subscriptions → Subscriptions).', 'Pick the subscription → Cancel subscription.'],
    note: 'GOOGLE * charges can be app subscriptions bought on Android. Uninstalling the app does not cancel it.' },
  { id: 'googleone', name: 'Google One', cat: 'software', re: /GOOGLE \*?GOOGLE ONE|GOOGLE ONE|GOOGLE \*STORAGE|GOOGLE STORAGE/,
    url: 'https://one.google.com/settings', diff: 'easy',
    steps: ['Open Google One settings.', 'Cancel membership.'] },
  { id: 'paypal', name: 'PayPal automatic payment', cat: 'store', re: /^PAYPAL\s*\*?\s*$/, multi: true,
    url: 'https://www.paypal.com/myaccount/autopay/', diff: 'easy',
    steps: ['Log in to PayPal → Settings → Payments → Manage automatic payments.', 'Pick the merchant → Cancel.'],
    note: 'Cancelling in PayPal stops PayPal from paying, but also cancel with the merchant so you are not billed another way.' },

  // ---- Video
  { id: 'netflix', name: 'Netflix', cat: 'video', re: /NETFLIX/, url: 'https://www.netflix.com/cancelplan', diff: 'easy',
    steps: ['Sign in, open the link.', 'Click Finish Cancellation.'], note: 'You keep access until the end of the paid period.' },
  { id: 'hulu', name: 'Hulu', cat: 'video', re: /\bHULU/, url: 'https://secure.hulu.com/account', diff: 'medium',
    steps: ['Sign in → Account.', 'Under Your Subscription, click Cancel.', 'Skip the "pause instead" offer if you want it gone.'], note: 'If Hulu is part of a Disney bundle, cancel the bundle in your Disney+ account.' },
  { id: 'disney', name: 'Disney+', cat: 'video', re: /DISNEY ?PLUS|DISNEY\+|DISNEYPLUS/, url: 'https://www.disneyplus.com/account', diff: 'easy',
    steps: ['Sign in → Account.', 'Select your subscription → Cancel Subscription.'] },
  { id: 'max', name: 'HBO Max', cat: 'video', re: /HBO ?MAX|\bMAX\.COM|WARNER ?BROS ?DISC|HBOMAX/, diff: 'easy',
    steps: ['Sign in → profile → Subscription.', 'Cancel Your Subscription.'], note: 'If billed by your cable, phone or internet provider, cancel with them instead.' },
  { id: 'paramount', name: 'Paramount+', cat: 'video', re: /PARAMOUNT ?\+|PARAMOUNT ?PLUS|PARAMOUNTPLUS|CBS ALL ACCESS/, url: 'https://www.paramountplus.com/account/', diff: 'easy',
    steps: ['Sign in → Account.', 'Cancel Subscription.'] },
  { id: 'peacock', name: 'Peacock', cat: 'video', re: /PEACOCK/, diff: 'easy',
    steps: ['Sign in on the web → profile → Account → Plans & Payment.', 'Change Plan → Cancel Plan.'] },
  { id: 'youtube', name: 'YouTube Premium / Music', cat: 'video', re: /YOUTUBE ?PREMIUM|YOUTUBEPREMIUM|GOOGLE \*YOUTUBE(?! ?TV)|YOUTUBE MUSIC|GOOGLE \*YOUTUBEPREMIUM/, url: 'https://www.youtube.com/paid_memberships', diff: 'easy',
    steps: ['Open the link while signed in.', 'Manage membership → Deactivate / Cancel.'], note: APPLE_NOTE },
  { id: 'youtubetv', name: 'YouTube TV', cat: 'video', re: /YOUTUBE ?TV|GOOGLE \*YOUTUBE ?TV/, url: 'https://tv.youtube.com/settings/membership', diff: 'medium',
    steps: ['Settings → Membership.', 'Manage → Cancel membership (it will offer a pause first).'] },
  { id: 'primevideo', name: 'Prime Video Channels', cat: 'video', re: /PRIME VIDEO|AMZN ?\*?CHANNELS|PRIMEVIDEO|AMAZON CHANNELS/, url: 'https://www.amazon.com/yourmembershipsandsubscriptions', diff: 'easy',
    steps: ['Open Memberships & Subscriptions.', 'Find the channel → Cancel subscription.'], note: 'Add-on channels (Max, Paramount+, Starz, etc.) bought through Amazon bill as Prime Video.' },
  { id: 'appletv', name: 'Apple TV', cat: 'video', re: /APPLE TV\+/, url: 'https://apps.apple.com/account/subscriptions', diff: 'easy', steps: ['Cancel in Apple subscriptions.'] },
  { id: 'espn', name: 'ESPN+', cat: 'video', re: /ESPN ?\+|ESPN ?PLUS|ESPN/, diff: 'easy', steps: ['Sign in → Account.', 'Subscriptions → Cancel.'], note: 'ESPN bundled with Disney+ is managed in your Disney+ account.' },
  { id: 'sling', name: 'Sling TV', cat: 'video', re: /SLING(\.COM| TV)/, diff: 'medium', steps: ['Sign in → My Account.', 'Cancel Subscription (decline the offers).'] },
  { id: 'fubo', name: 'Fubo', cat: 'video', re: /\bFUBO/, diff: 'medium', steps: ['Sign in on the web → My Profile → Subscription & Billing.', 'Cancel Subscription.'] },
  { id: 'philo', name: 'Philo', cat: 'video', re: /\bPHILO\b/, diff: 'easy', steps: ['Account → Cancel subscription.'] },
  { id: 'crunchyroll', name: 'Crunchyroll', cat: 'video', re: /CRUNCHYROLL/, diff: 'easy', steps: ['Account → Membership info → Cancel.'], note: APPLE_NOTE },
  { id: 'starz', name: 'Starz', cat: 'video', re: /\bSTARZ/, diff: 'easy', steps: ['Account → Cancel subscription.'], note: 'If you subscribed through Amazon or Apple, cancel there.' },
  { id: 'amcplus', name: 'AMC+', cat: 'video', re: /AMC ?\+|AMC ?PLUS/, diff: 'easy', steps: ['Account → Cancel subscription.'] },
  { id: 'mgm', name: 'MGM+', cat: 'video', re: /MGM ?\+|MGM ?PLUS|EPIX/, diff: 'easy', steps: ['Account → Cancel subscription.'] },
  { id: 'britbox', name: 'BritBox', cat: 'video', re: /BRITBOX/, diff: 'easy', steps: ['My Account → Cancel subscription.'] },
  { id: 'dazn', name: 'DAZN', cat: 'video', re: /\bDAZN/, diff: 'medium', steps: ['My Account → Subscription → Cancel.'], note: 'Annual plans billed monthly may not be cancellable before the year ends.' },
  { id: 'curiosity', name: 'CuriosityStream', cat: 'video', re: /CURIOSITY ?STREAM/, diff: 'easy', steps: ['Account → Cancel subscription.'] },
  { id: 'shudder', name: 'Shudder', cat: 'video', re: /SHUDDER/, diff: 'easy', steps: ['Account → Cancel membership.'] },

  // ---- Music & audio
  { id: 'spotify', name: 'Spotify', cat: 'music', re: /SPOTIFY/, url: 'https://www.spotify.com/account/overview/', diff: 'easy',
    steps: ['Sign in at spotify.com (not the app).', 'Manage your plan → Cancel Premium.'], note: APPLE_NOTE },
  { id: 'applemusic', name: 'Apple Music', cat: 'music', re: /APPLE MUSIC/, url: 'https://apps.apple.com/account/subscriptions', diff: 'easy', steps: ['Cancel in Apple subscriptions.'] },
  { id: 'amazonmusic', name: 'Amazon Music Unlimited', cat: 'music', re: /AMAZON MUSIC|AMZN MUSIC|AMAZON DIGITAL.*MUSIC/, url: 'https://www.amazon.com/yourmembershipsandsubscriptions', diff: 'easy', steps: ['Memberships & Subscriptions → Amazon Music Unlimited → Cancel.'] },
  { id: 'audible', name: 'Audible', cat: 'news', re: /AUDIBLE/, diff: 'medium',
    steps: ['Sign in on the Audible website (the app cannot cancel).', 'Account details → Cancel membership.', 'Spend leftover credits first: you lose them when you cancel.'] },
  { id: 'siriusxm', name: 'SiriusXM', cat: 'music', re: /SIRIUS ?XM|SIRIUSXM|SIRIUS RADIO|\bSXM\b/, diff: 'hard',
    steps: ['Try online first: sign in → Manage subscription → Cancel.', 'If that fails, use chat or call and say "cancel", not "lower my price".', 'Write down the date, agent name and confirmation number.'],
    note: 'New York sued SiriusXM in 2023 over cancellation obstacles. Expect repeated retention offers.' },
  { id: 'pandora', name: 'Pandora', cat: 'music', re: /PANDORA/, diff: 'easy', steps: ['Settings → Account → Subscription → Cancel.'], note: APPLE_NOTE },
  { id: 'tidal', name: 'TIDAL', cat: 'music', re: /\bTIDAL\b/, diff: 'easy', steps: ['Account → Manage subscription → Cancel.'] },
  { id: 'deezer', name: 'Deezer', cat: 'music', re: /DEEZER/, diff: 'easy', steps: ['Account settings → Manage subscription → Cancel.'] },
  { id: 'soundcloud', name: 'SoundCloud', cat: 'music', re: /SOUNDCLOUD/, diff: 'easy', steps: ['Settings → Subscription → Cancel.'] },

  // ---- Software, cloud & AI
  { id: 'adobe', name: 'Adobe', cat: 'software', re: /ADOBE/, url: 'https://account.adobe.com/plans', diff: 'hard',
    steps: ['Plans → Manage plan → Cancel your plan.', 'Check the plan type before you confirm: "annual, billed monthly" carries an early-termination fee.', 'If the fee is shown, ask chat support to waive it or switch you to month-to-month first.'],
    note: 'The FTC sued Adobe in 2024 over hidden early-termination fees and a hard cancellation flow.' },
  { id: 'microsoft', name: 'Microsoft 365 / Xbox', cat: 'software', re: /MICROSOFT|MSFT \*|MSBILL|XBOX/, url: 'https://account.microsoft.com/services', diff: 'easy',
    steps: ['Open Microsoft account → Subscriptions.', 'Manage → Cancel subscription (or turn off recurring billing).'] },
  { id: 'dropbox', name: 'Dropbox', cat: 'software', re: /DROPBOX/, url: 'https://www.dropbox.com/account/plan', diff: 'easy', steps: ['Settings → Plan → Cancel plan.'] },
  { id: 'icloud', name: 'iCloud+', cat: 'software', re: /ICLOUD/, url: 'https://apps.apple.com/account/subscriptions', diff: 'easy', steps: ['iPhone Settings → your name → iCloud → Manage storage → Change plan → Downgrade.'] },
  { id: 'canva', name: 'Canva', cat: 'software', re: /CANVA/, url: 'https://www.canva.com/settings/billing-and-teams', diff: 'easy', steps: ['Settings → Billing & plans → Cancel subscription.'] },
  { id: 'grammarly', name: 'Grammarly', cat: 'software', re: /GRAMMARLY/, diff: 'easy', steps: ['Account → Subscription → Cancel subscription.'] },
  { id: 'notion', name: 'Notion', cat: 'software', re: /NOTION/, diff: 'easy', steps: ['Settings → Billing → Downgrade/Cancel.'] },
  { id: 'zoom', name: 'Zoom', cat: 'software', re: /ZOOM\.US|ZOOM\.COM|ZOOM VIDEO/, diff: 'easy', steps: ['Account Management → Plans and Billing → Cancel Subscription.'] },
  { id: 'github', name: 'GitHub', cat: 'software', re: /GITHUB/, url: 'https://github.com/settings/billing', diff: 'easy',
    plans: [{ name: 'Pro', price: 4 }, { name: 'Copilot Pro', price: 10 }, { name: 'Copilot Pro+', price: 39 }, { name: 'Copilot Pro (yearly)', price: 100, yearly: true }, { name: 'Copilot Pro+ (yearly)', price: 390, yearly: true }],
    steps: ['Settings → Billing and licensing → Licensing / Plans and usage.', 'Cancel Copilot and downgrade the plan separately; they are billed as separate items.'] },
  { id: '1password', name: '1Password', cat: 'security', re: /1PASSWORD|AGILEBITS/, diff: 'easy', steps: ['Account → Billing → Cancel subscription.'] },
  { id: 'lastpass', name: 'LastPass', cat: 'security', re: /LASTPASS|LOGMEIN/, diff: 'medium', steps: ['Account → Subscription → Cancel / turn off auto-renew.'] },
  { id: 'evernote', name: 'Evernote', cat: 'software', re: /EVERNOTE/, diff: 'medium', steps: ['Account settings → Subscription → Cancel.'], note: 'Annual renewals have surprised many users. Check the renewal date.' },
  { id: 'squarespace', name: 'Squarespace', cat: 'software', re: /SQUARESPACE|SQSP\*/, diff: 'medium', steps: ['Settings → Billing → cancel the site plan and any domain or email add-ons separately.'] },
  { id: 'wix', name: 'Wix', cat: 'software', re: /\bWIX\.COM|WIX\*/, diff: 'medium', steps: ['Subscriptions → turn off auto-renew for each premium plan, domain and mailbox.'] },
  { id: 'godaddy', name: 'GoDaddy', cat: 'software', re: /GODADDY|DNH\*GODADDY/, diff: 'medium', steps: ['Account → Renewals & Billing → turn off auto-renew for each product.'], note: 'Domains, email and SSL add-ons each renew separately.' },
  // `plans` lets us name the tier from the amount (sales tax tolerated), so three Claude charges read as
  // "Max 20x, Max 20x, Pro" instead of one mystery merchant. `usage` = pay-as-you-go credits, not a plan.
  { id: 'openai-api', name: 'OpenAI API', cat: 'ai', usage: true, re: /OPENAI ?\*? ?API|PLATFORM\.OPENAI/, url: 'https://platform.openai.com/settings/organization/billing', diff: 'easy',
    steps: ['platform.openai.com → Settings → Billing.', 'Turn off auto recharge, then remove the payment method if you are done.'] },
  { id: 'chatgpt', name: 'ChatGPT', cat: 'ai', re: /OPENAI|CHATGPT/, url: 'https://chatgpt.com/#settings/Account', diff: 'easy',
    plans: [{ name: 'Plus', price: 20 }, { name: 'Pro', price: 200 }, { name: 'Business', price: 30 }, { name: 'Business', price: 25 }],
    steps: ['Profile → Settings → Account.', 'Manage → Cancel plan. Codex access ends with the plan.'], note: APPLE_NOTE + ' Each ChatGPT login is billed separately, so cancel every account you no longer use.' },
  { id: 'claude', name: 'Claude', cat: 'ai', re: /ANTHROPIC|CLAUDE\.AI|CLAUDE AI/, url: 'https://claude.ai/settings/billing', diff: 'easy',
    plans: [{ name: 'Pro', price: 20 }, { name: 'Pro', price: 17 }, { name: 'Pro (yearly)', price: 200, yearly: true }, { name: 'Max 5x', price: 100 }, { name: 'Max 20x', price: 200 }, { name: 'Team', price: 30 }, { name: 'Team', price: 25 }],
    steps: ['Settings → Billing → Cancel plan. Claude Code access ends with the plan.'], note: APPLE_NOTE + ' Each Claude login is billed separately, so cancel every account you no longer use.' },
  { id: 'cursor', name: 'Cursor', cat: 'ai', re: /\bCURSOR\b|ANYSPHERE/, url: 'https://cursor.com/dashboard', diff: 'easy',
    plans: [{ name: 'Pro', price: 20 }, { name: 'Pro+', price: 60 }, { name: 'Ultra', price: 200 }, { name: 'Teams', price: 40 }, { name: 'Pro (yearly)', price: 192, yearly: true }],
    steps: ['cursor.com → Dashboard → Settings → Manage subscription → Cancel.'], note: 'Usage beyond the plan is billed separately. Turn off usage-based pricing if you do not want overage charges.' },
  { id: 'windsurf', name: 'Windsurf', cat: 'ai', re: /WINDSURF|CODEIUM/, diff: 'easy', plans: [{ name: 'Pro', price: 15 }, { name: 'Teams', price: 30 }], steps: ['Profile → Plans and billing → Cancel plan.'] },
  { id: 'grok', name: 'SuperGrok', cat: 'ai', re: /SUPERGROK|\bX\.AI\b|\bXAI\b/, diff: 'easy', plans: [{ name: 'SuperGrok', price: 30 }, { name: 'Heavy', price: 300 }], steps: ['grok.com → Settings → Subscription → Cancel.'], note: APPLE_NOTE },
  { id: 'openrouter', name: 'OpenRouter', cat: 'ai', usage: true, re: /OPENROUTER/, url: 'https://openrouter.ai/settings/credits', diff: 'easy', steps: ['Settings → Credits → turn off auto top-up.'] },
  { id: 'midjourney', name: 'Midjourney', cat: 'ai', re: /MIDJOURNEY/, diff: 'easy', plans: [{ name: 'Basic', price: 10 }, { name: 'Standard', price: 30 }, { name: 'Pro', price: 60 }, { name: 'Mega', price: 120 }], steps: ['Manage Subscription → Cancel plan.'] },
  { id: 'perplexity', name: 'Perplexity', cat: 'ai', re: /PERPLEXITY/, diff: 'easy', plans: [{ name: 'Pro', price: 20 }, { name: 'Max', price: 200 }], steps: ['Settings → Subscription → Cancel.'] },
  { id: 'gemini', name: 'Google AI', cat: 'ai', re: /GOOGLE \*?GEMINI|GOOGLE AI PRO|GOOGLE AI ULTRA|GOOGLE ONE AI/, url: 'https://one.google.com/settings', diff: 'easy',
    plans: [{ name: 'AI Pro', price: 19.99 }, { name: 'AI Ultra', price: 249.99 }], steps: ['Google One settings → Cancel membership.'] },
  { id: 'copilot', name: 'Copilot Pro', cat: 'ai', re: /COPILOT/, url: 'https://account.microsoft.com/services', diff: 'easy', steps: ['Microsoft account → Subscriptions → Cancel.'] },
  { id: 'elevenlabs', name: 'ElevenLabs', cat: 'ai', re: /ELEVENLABS|ELEVEN LABS/, diff: 'easy', steps: ['Profile → Subscription → Cancel.'] },
  { id: 'suno', name: 'Suno', cat: 'ai', re: /\bSUNO\b/, diff: 'easy', steps: ['Profile → Manage subscription → Cancel.'] },
  { id: 'runway', name: 'Runway', cat: 'ai', re: /RUNWAYML|RUNWAY AI/, diff: 'easy', steps: ['Settings → Plans & billing → Cancel.'] },
  { id: 'replit', name: 'Replit', cat: 'ai', re: /REPLIT/, diff: 'easy', steps: ['Account → Billing → Cancel plan.'], note: 'Agent usage beyond the plan is billed on top. Check usage alerts.' },
  { id: 'lovable', name: 'Lovable', cat: 'ai', re: /LOVABLE/, diff: 'easy', steps: ['Settings → Plans & billing → Cancel.'] },
  { id: 'characterai', name: 'Character.AI', cat: 'ai', re: /CHARACTER\.?AI|CHARACTER AI/, diff: 'easy', steps: ['Settings → Subscription → Cancel.'], note: APPLE_NOTE },

  // ---- News & reading
  { id: 'nyt', name: 'The New York Times', cat: 'news', re: /NYTIMES|NY TIMES|NEW YORK TIMES|NYT\b/, url: 'https://myaccount.nytimes.com/', diff: 'medium',
    steps: ['Sign in → Account → Subscription overview.', 'Cancel subscription. In some states this is online; elsewhere you may be routed to chat.'], note: 'Intro prices of a few dollars jump to full price after the first year.' },
  { id: 'wsj', name: 'The Wall Street Journal', cat: 'news', re: /WSJ|WALL ?STREET ?J|DOW JONES/, diff: 'hard',
    steps: ['Customer Center → Subscriptions → Cancel (where offered online).', 'Otherwise use live chat or call, and ask for written confirmation.'] },
  { id: 'wapo', name: 'The Washington Post', cat: 'news', re: /WASHINGTON ?POST|WASHPOST|WP DIGITAL/, diff: 'medium', steps: ['Account → Subscription → Cancel subscription.'] },
  { id: 'kindle', name: 'Kindle Unlimited', cat: 'news', re: /KINDLE ?UNL|KINDLE SVCS|KINDLE UNLTD/, url: 'https://www.amazon.com/yourmembershipsandsubscriptions', diff: 'easy', steps: ['Memberships & Subscriptions → Kindle Unlimited → Cancel.'] },
  { id: 'scribd', name: 'Scribd / Everand', cat: 'news', re: /SCRIBD|EVERAND/, diff: 'easy', steps: ['Account settings → Membership → End membership.'] },
  { id: 'medium', name: 'Medium', cat: 'news', re: /MEDIUM\.COM|MEDIUM CORP|MEDIUM MEMBERSHIP/, diff: 'easy', steps: ['Settings → Membership and payment → Cancel.'] },
  { id: 'substack', name: 'Substack', cat: 'news', re: /SUBSTACK/, multi: true, diff: 'easy', steps: ['Substack → Settings → Subscriptions.', 'Pick each paid newsletter → Cancel.'] },
  { id: 'patreon', name: 'Patreon', cat: 'creator', re: /PATREON/, multi: true, diff: 'easy', steps: ['Patreon → Memberships.', 'Pick the creator → Edit → Cancel membership.'] },
  { id: 'onlyfans', name: 'OnlyFans', cat: 'creator', re: /ONLYFANS|OF \*|FENIX INTERNET/, multi: true, diff: 'easy', steps: ['Profile → Subscriptions → turn off Auto-Renew for each.'] },
  { id: 'twitch', name: 'Twitch', cat: 'creator', re: /TWITCH/, multi: true, diff: 'easy', steps: ['Subscriptions page → each channel → Don\'t Renew.'] },
  { id: 'discord', name: 'Discord Nitro', cat: 'creator', re: /DISCORD/, diff: 'easy', steps: ['User Settings → Subscriptions → Cancel.'] },

  // ---- Fitness & wellness
  { id: 'planetfitness', name: 'Planet Fitness', cat: 'fitness', re: /PLANET ?FIT|PF CLUB|PLANET FITNESS/, diff: 'hard',
    steps: ['Check the app or website: some clubs now allow online cancellation.', 'If not, cancel in person at your home club, or send a certified letter to your home club.', 'Keep the certified mail receipt. It is your proof.'],
    note: 'There is also an annual fee, often charged months after you join. Look for it as a separate yearly charge.' },
  { id: 'lafitness', name: 'LA Fitness', cat: 'fitness', re: /LA ?FITNESS|FITNESS INTERNATIONAL|ESPORTA/, diff: 'hard',
    steps: ['Download the cancellation form from the LA Fitness website and mail it (certified), or use the online form if available.', 'Cancellation can take a billing cycle to take effect.'] },
  { id: 'anytime', name: 'Anytime Fitness', cat: 'fitness', re: /ANYTIME ?FIT/, diff: 'hard', steps: ['Contact your home club. Many require written notice 30 days ahead.'] },
  { id: 'crunch', name: 'Crunch Fitness', cat: 'fitness', re: /CRUNCH ?FIT|CRUNCH\b/, diff: 'hard', steps: ['Cancel at the front desk or by certified letter to your home club.'] },
  { id: 'gym', name: 'Gym membership', cat: 'fitness', re: /\bGYM\b|FITNESS CLUB|ATHLETIC CLUB|24 HOUR FIT|EQUINOX|ORANGETHEORY|OTF\b|YMCA|GOLD'?S GYM|LIFE ?TIME FIT/, diff: 'hard',
    steps: ['Read your contract for the cancellation method and notice period.', 'Send written notice by certified mail if the gym makes online cancellation hard.', 'Many states have health-club laws that let you cancel by mail.'] },
  { id: 'peloton', name: 'Peloton', cat: 'fitness', re: /PELOTON/, diff: 'easy', steps: ['Sign in on the website → Subscriptions → Cancel.'], note: APPLE_NOTE },
  { id: 'strava', name: 'Strava', cat: 'fitness', re: /STRAVA/, diff: 'easy', steps: ['Settings → My Account → Cancel subscription (web).'], note: APPLE_NOTE },
  { id: 'noom', name: 'Noom', cat: 'fitness', re: /\bNOOM/, diff: 'hard', steps: ['Open the app → Settings → Cancel, or message your coach asking to cancel.', 'Ask for a written confirmation.'],
    note: 'Noom agreed to a $62M class-action settlement in 2022 over trial auto-renewals and cancellation.' },
  { id: 'ww', name: 'WeightWatchers', cat: 'fitness', re: /WEIGHT ?WATCHERS|\bWW INTL|WW\.COM/, diff: 'medium', steps: ['Account settings → Subscription → Cancel.'] },
  { id: 'calm', name: 'Calm', cat: 'fitness', re: /CALM\.COM|\bCALM\b/, diff: 'easy', steps: ['Profile → Manage subscription → Turn off auto-renew.'], note: APPLE_NOTE },
  { id: 'headspace', name: 'Headspace', cat: 'fitness', re: /HEADSPACE/, diff: 'easy', steps: ['Profile → Manage subscription → Cancel.'], note: APPLE_NOTE },
  { id: 'betterhelp', name: 'BetterHelp', cat: 'fitness', re: /BETTERHELP/, diff: 'easy', steps: ['Account settings → Subscription → Quit therapy / cancel.'] },
  { id: 'myfitnesspal', name: 'MyFitnessPal', cat: 'fitness', re: /MYFITNESSPAL/, diff: 'easy', steps: ['Settings → Subscription → Cancel.'], note: APPLE_NOTE },

  // ---- Food & delivery
  { id: 'dashpass', name: 'DoorDash DashPass', cat: 'food', re: /DASHPASS|DOORDASH ?DASHPASS|DD \*?DASHPASS/, diff: 'easy', steps: ['Account → DashPass → End subscription.'] },
  { id: 'uberone', name: 'Uber One', cat: 'food', re: /UBER ?ONE|UBER \*ONE|UBER\*? ?PASS/, diff: 'medium', steps: ['Uber app → Account → Uber One → Manage membership → End membership.'], note: 'The FTC sued Uber in 2025 over Uber One sign-ups and cancellation.' },
  { id: 'grubhubplus', name: 'Grubhub+', cat: 'food', re: /GRUBHUB ?\+|GRUBHUB PLUS/, diff: 'easy', steps: ['Account → Grubhub+ → Cancel.'] },
  { id: 'instacart', name: 'Instacart+', cat: 'food', re: /INSTACART ?\+|INSTACART ?PLUS|INSTACART MEMBERSHIP|INSTACART EXPRESS/, diff: 'easy', steps: ['Account → Instacart+ → End membership.'] },
  { id: 'hellofresh', name: 'HelloFresh', cat: 'food', re: /HELLO ?FRESH/, diff: 'medium', steps: ['Account settings → Plan settings → Cancel plan.', 'Deliveries already locked in still ship: cancel before the weekly cutoff.'] },
  { id: 'factor', name: 'Factor', cat: 'food', re: /FACTOR ?75|FACTOR MEALS|\bFACTOR\b/, diff: 'medium', steps: ['Account → Plan settings → Cancel plan (before the weekly cutoff).'] },
  { id: 'homechef', name: 'Home Chef', cat: 'food', re: /HOME ?CHEF/, diff: 'medium', steps: ['Account → Preferences → Deactivate account.'] },
  { id: 'blueapron', name: 'Blue Apron', cat: 'food', re: /BLUE ?APRON/, diff: 'medium', steps: ['Account → Plan settings → Cancel.'] },
  { id: 'everyplate', name: 'EveryPlate', cat: 'food', re: /EVERY ?PLATE/, diff: 'medium', steps: ['Account → Plan settings → Cancel plan.'] },

  // ---- Shopping memberships
  { id: 'prime', name: 'Amazon Prime', cat: 'shopping', re: /AMAZON PRIME|AMZN PRIME|PRIME MEMBERSHIP|PRIME\*/, url: 'https://www.amazon.com/mc', diff: 'medium',
    steps: ['Open Prime membership management.', 'End membership, then click through each "are you sure" page until you see the confirmation.'],
    note: 'The FTC sued Amazon in 2023 over a confusing Prime cancellation flow, and Amazon agreed to a $2.5 billion settlement in 2025.' },
  { id: 'walmartplus', name: 'Walmart+', cat: 'shopping', re: /WALMART ?\+|WALMART PLUS|WMT ?PLUS/, diff: 'easy', steps: ['Account → Walmart+ → Manage membership → Cancel.'] },
  { id: 'costco', name: 'Costco membership', cat: 'shopping', re: /COSTCO.*(MEMBER|RENEW|ANNUAL)|COSTCO MEMBERSHIP/, diff: 'medium', steps: ['Cancel at a warehouse membership counter or by calling.', 'Costco refunds the membership fee if you cancel.'] },
  { id: 'samsclub', name: "Sam's Club membership", cat: 'shopping', re: /SAMS ?CLUB.*(MEMBER|RENEW)|SAMSCLUB MEMBERSHIP/, diff: 'medium', steps: ['Account → Membership → turn off auto-renew, or ask at the club.'] },
  { id: 'dollarshave', name: 'Dollar Shave Club', cat: 'shopping', re: /DOLLAR ?SHAVE/, diff: 'easy', steps: ['Account → Membership → Cancel.'] },
  { id: 'fabfitfun', name: 'FabFitFun', cat: 'shopping', re: /FABFITFUN/, diff: 'medium', steps: ['Account → Membership → Cancel membership (annual plans may not refund).'] },
  { id: 'ipsy', name: 'Ipsy', cat: 'shopping', re: /\bIPSY/, diff: 'medium', steps: ['Account → Settings → Cancel membership.'] },
  { id: 'barkbox', name: 'BarkBox', cat: 'shopping', re: /BARKBOX|BARK \*|BARKSHOP/, diff: 'hard', steps: ['Call or chat with support to cancel; ask for a confirmation email.'] },
  { id: 'chewy', name: 'Chewy Autoship', cat: 'shopping', re: /CHEWY.*AUTOSHIP/, diff: 'easy', steps: ['Account → Autoship → Cancel Autoship.'] },
  { id: 'subscribesave', name: 'Amazon Subscribe & Save', cat: 'shopping', re: /SUBSCRIBE ?(&|AND) ?SAVE/, url: 'https://www.amazon.com/auto-deliveries', diff: 'easy', steps: ['Subscribe & Save → each item → Cancel subscription.'] },

  // ---- Gaming
  { id: 'psplus', name: 'PlayStation Plus', cat: 'gaming', re: /PLAYSTATION|SONY INTERACTIVE|PLAYSTATION NETWORK|\bPSN\b/, diff: 'easy', steps: ['Account Management → Subscriptions Management → Turn Off Auto-Renew.'] },
  { id: 'nintendo', name: 'Nintendo Switch Online', cat: 'gaming', re: /NINTENDO/, diff: 'easy', steps: ['Nintendo Account → Shop menu → Subscriptions → turn off automatic renewal.'] },
  { id: 'eaplay', name: 'EA Play', cat: 'gaming', re: /\bEA PLAY|ELECTRONIC ARTS|EA \*ORIGIN/, diff: 'easy', steps: ['EA account → Subscriptions → Cancel.'] },
  { id: 'ubisoft', name: 'Ubisoft+', cat: 'gaming', re: /UBISOFT/, diff: 'easy', steps: ['Ubisoft account → Subscriptions → Cancel.'] },
  { id: 'roblox', name: 'Roblox Premium', cat: 'gaming', re: /ROBLOX/, diff: 'easy', steps: ['Settings → Billing → Cancel Renewal.'], note: 'Kids often subscribe through Apple or Google. Check those lists too.' },

  // ---- Dating
  { id: 'tinder', name: 'Tinder', cat: 'dating', re: /TINDER/, diff: 'medium', steps: ['If subscribed on iPhone/Android, cancel in that store.', 'Deleting the app or account does not cancel billing.'] },
  { id: 'bumble', name: 'Bumble', cat: 'dating', re: /BUMBLE/, diff: 'medium', steps: ['Cancel in Apple/Google subscriptions, or on the web under Settings → Subscription.'] },
  { id: 'hinge', name: 'Hinge', cat: 'dating', re: /\bHINGE/, diff: 'medium', steps: ['Cancel in Apple/Google subscriptions.'] },
  { id: 'match', name: 'Match.com', cat: 'dating', re: /MATCH\.COM|MATCH GROUP|MATCHCOM/, diff: 'hard', steps: ['Settings → Manage subscription → Cancel (decline offers).', 'Get the confirmation email.'], note: 'The FTC sued Match in 2019 partly over its cancellation process. Match settled in 2025.' },
  { id: 'eharmony', name: 'eHarmony', cat: 'dating', re: /EHARMONY/, diff: 'hard', steps: ['Settings → Billing → turn off auto-renewal.', 'Plans renew for the same length as the original term.'] },

  // ---- Security & VPN
  { id: 'norton', name: 'Norton / Gen Digital', cat: 'security', re: /NORTON|SYMANTEC|GEN DIGITAL|LIFELOCK|AVAST|AVG TECH/, diff: 'hard',
    steps: ['Sign in at your Norton account → My Subscriptions → turn off Automatic Renewal.', 'Ask for a refund if renewed in the last 60 days. Norton usually allows it.'], note: 'Auto-renewal is often at a much higher price than year one.' },
  { id: 'mcafee', name: 'McAfee', cat: 'security', re: /MCAFEE/, diff: 'hard', steps: ['My Account → Auto-Renewal Settings → Turn off.', 'Request a refund within 30 days of a renewal.'], note: 'Renewal prices are often double the first-year price.' },
  { id: 'nordvpn', name: 'NordVPN / Nord Security', cat: 'security', re: /NORD ?VPN|NORDSEC|NORD SECURITY|NORDPASS/, diff: 'medium', steps: ['Nord Account → Billing → Subscriptions → Cancel auto-renewal.'], note: 'Multi-year plans renew at a higher price. 30-day refund window.' },
  { id: 'expressvpn', name: 'ExpressVPN', cat: 'security', re: /EXPRESS ?VPN/, diff: 'medium', steps: ['My Account → Subscription → Turn off automatic renewal.'] },
  { id: 'surfshark', name: 'Surfshark', cat: 'security', re: /SURFSHARK/, diff: 'medium', steps: ['Account → Subscription → Cancel auto-renewal.'] },
  { id: 'ring', name: 'Ring Protect', cat: 'home', re: /\bRING\b|RING\.COM|RING PROTECT/, diff: 'easy', steps: ['Ring account → Plans → Cancel plan.'] },
  { id: 'simplisafe', name: 'SimpliSafe', cat: 'home', re: /SIMPLISAFE/, diff: 'medium', steps: ['Account → Monitoring → Cancel (may require calling).'] },
  { id: 'adt', name: 'ADT', cat: 'home', re: /\bADT\b/, diff: 'hard', steps: ['Read your contract: early cancellation can cost a large share of the remaining term.', 'Call to cancel and request written confirmation.'] },
  { id: 'experian', name: 'Experian CreditWorks', cat: 'security', re: /EXPERIAN/, diff: 'medium', steps: ['Account → Membership → Cancel.'] },
  { id: 'identityguard', name: 'Identity Guard / Aura', cat: 'security', re: /IDENTITY ?GUARD|\bAURA\b/, diff: 'medium', steps: ['Account → Subscription → Cancel.'] },

  // ---- Learning
  { id: 'duolingo', name: 'Duolingo', cat: 'learning', re: /DUOLINGO/, diff: 'easy', steps: ['Cancel where you subscribed: Apple, Google Play, or duolingo.com Settings → Subscription.'] },
  { id: 'chegg', name: 'Chegg', cat: 'learning', re: /CHEGG/, diff: 'medium', steps: ['My account → Subscriptions → Cancel subscription.'] },
  { id: 'coursera', name: 'Coursera', cat: 'learning', re: /COURSERA/, diff: 'easy', steps: ['My Purchases → Manage subscription → Cancel.'] },
  { id: 'masterclass', name: 'MasterClass', cat: 'learning', re: /MASTERCLASS/, diff: 'easy', steps: ['Settings → Membership → turn off auto-renew.'], note: 'Annual plan. Renews once a year, easy to forget.' },
  { id: 'linkedin', name: 'LinkedIn Premium', cat: 'learning', re: /LINKEDIN/, diff: 'easy', steps: ['Me → Premium features → Manage Premium account → Cancel subscription.'], note: APPLE_NOTE },
  { id: 'babbel', name: 'Babbel', cat: 'learning', re: /BABBEL/, diff: 'easy', steps: ['Account settings → Subscription → Cancel.'] },
  { id: 'ancestry', name: 'Ancestry', cat: 'learning', re: /ANCESTRY/, diff: 'medium', steps: ['Account settings → Membership → Cancel subscription.'] },

  // ---- Home & car
  { id: 'onstar', name: 'OnStar / Connected car', cat: 'home', re: /ONSTAR|SIRIUS.*CAR|TESLA.*CONNECT|TOYOTA.*CONNECT|FORDPASS|MYQ/, diff: 'medium', steps: ['Cancel in the car-maker app or by calling the service line.'] },
  { id: 'xfinitysub', name: 'Peacock via Xfinity', cat: 'video', re: /XFINITY.*PEACOCK/, diff: 'medium', steps: ['Cancel in your Xfinity account add-ons.'] },
];

// Recurring bills that are not "subscriptions" you forgot about, but are still worth reviewing.
export const BILLERS = [
  { id: 'xfinity', name: 'Xfinity / Comcast', cat: 'telecom', re: /XFINITY|COMCAST/ },
  { id: 'spectrum', name: 'Spectrum', cat: 'telecom', re: /SPECTRUM|CHARTER COMM/ },
  { id: 'att', name: 'AT&T', cat: 'telecom', re: /\bAT ?& ?T\b|\bATT\b|AT&T/ },
  { id: 'verizon', name: 'Verizon', cat: 'telecom', re: /VERIZON|VZWRLSS|VZ WIRELESS/ },
  { id: 'tmobile', name: 'T-Mobile', cat: 'telecom', re: /T-?MOBILE/ },
  { id: 'cox', name: 'Cox', cat: 'telecom', re: /\bCOX (COMM|CABLE)/ },
  { id: 'directv', name: 'DIRECTV', cat: 'telecom', re: /DIRECTV/ },
  { id: 'dish', name: 'DISH', cat: 'telecom', re: /\bDISH NETWORK|\bDISH\b/ },
  { id: 'mint', name: 'Mint Mobile', cat: 'telecom', re: /MINT MOBILE/ },
  { id: 'visible', name: 'Visible', cat: 'telecom', re: /VISIBLE/ },
  { id: 'cricket', name: 'Cricket', cat: 'telecom', re: /CRICKET WIRELESS/ },
  { id: 'geico', name: 'GEICO', cat: 'insurance', re: /GEICO/ },
  { id: 'progressive', name: 'Progressive', cat: 'insurance', re: /PROGRESSIVE/ },
  { id: 'statefarm', name: 'State Farm', cat: 'insurance', re: /STATE ?FARM/ },
  { id: 'allstate', name: 'Allstate', cat: 'insurance', re: /ALLSTATE/ },
  { id: 'lemonade', name: 'Lemonade', cat: 'insurance', re: /LEMONADE/ },
  { id: 'libertymutual', name: 'Liberty Mutual', cat: 'insurance', re: /LIBERTY ?MUTUAL/ },
  { id: 'pge', name: 'PG&E', cat: 'utilities', re: /PGANDE|PG ?& ?E\b|PACIFIC GAS/ },
  { id: 'utility', name: 'Utility', cat: 'utilities', re: /PGANDE|PG ?& ?E|ELECTRIC|\bPOWER\b|\bENERGY\b|\bGAS CO|WATER|SEWER|PG&E|CON ?ED|DUKE ENERGY|NATIONAL GRID|DOMINION|EVERSOURCE|PSE&G|SCE\b|XCEL|ENTERGY/ },
];

// Everyday spending that repeats but is not a subscription. Excluded unless a MERCHANTS pattern matched first.
export const EVERYDAY = /KROGER|SAFEWAY|WHOLEFDS|WHOLE FOODS|TRADER JOE|PUBLIX|\bALDI\b|WAL-?MART(?! ?\+| ?PLUS)|WM SUPERCENTER|\bTARGET\b|COSTCO WHSE|COSTCO GAS|SAMSCLUB #|\bH-?E-?B\b|MEIJER|WEGMANS|FOOD LION|STOP & SHOP|SHOPRITE|\bSHELL\b|CHEVRON|EXXON|MOBIL\b|\bBP\b|\bARCO\b|SUNOCO|CIRCLE K|\bWAWA\b|SPEEDWAY|7-ELEVEN|QUIKTRIP|\bQT\b|MARATHON|VALERO|CITGO|STARBUCKS|DUNKIN|MCDONALD|CHIPOTLE|SUBWAY|TACO BELL|WENDY|BURGER KING|CHICK-FIL-A|PANERA|DOMINO|PIZZA HUT|SWEETGREEN|UBER ?\*? ?TRIP|UBER ?\*? ?EATS|LYFT|DOORDASH(?!.*DASHPASS)|GRUBHUB(?! ?\+| PLUS)|AMZN MKTP|AMAZON\.COM\*|AMAZON MKTPL|AMAZON MARK|CVS|WALGREENS|RITE AID|HOME DEPOT|LOWE'?S|IKEA|BEST BUY|DOLLAR GENERAL|DOLLAR TREE|FAMILY DOLLAR|PARKING|PARKMOBILE|\bTOLL|MTA\b|CLIPPER|VENTRA/;

// Money moving between accounts or coming in. Never a subscription.
export const NON_SPEND = /PAYMENT,? THANK YOU|THANK YOU FOR YOUR PAYMENT|AUTOPAY PAYMENT|ONLINE PAYMENT|MOBILE PAYMENT|CREDIT CARD PAYMENT|CARD PAYMENT|PAYMENT - THANK|PAYMENT RECEIVED|E-?PAYMENT|ACH PAYMENT|TRANSFER (TO|FROM)|ONLINE TRANSFER|INTERNAL TRANSFER|ONLINE BANKING TRANSFER|ZELLE|VENMO|CASH APP|SQUARE CASH|ATM WITHDRAWAL|ATM CASH|CASH WITHDRAWAL|\bWITHDRAWAL\b(?!.*FEE)|\bDEPOSIT|PAYROLL|DIRECT DEP|DIR DEP|INTEREST PAID|INTEREST EARNED|REFUND|RETURN|REVERSAL|CHECK #|\bCHECK \d|MORTGAGE|LOAN PMT|LOAN PAYMENT|STUDENT LN|NAVIENT|NELNET|MOHELA|RENT\b|APTS?\b|PROPERTY MGMT|BILL PAY(?!.*FEE)|BILLPAY/;

// Bank and card fees you can often get refunded just by asking.
export const FEE_TYPES = [
  { id: 'overdraft', re: /OVERDRAFT|\bOD FEE|\bNSF\b|INSUFFICIENT FUNDS|RETURNED ITEM|RETURN ITEM FEE|OVERDRAWN/, name: 'Overdraft / NSF fee',
    tip: 'Banks often refund a first or occasional overdraft fee on request. Ask for a "courtesy refund", and ask them to turn off overdraft coverage for debit card purchases so a declined card replaces the fee.' },
  { id: 'maintenance', re: /MONTHLY (MAINTENANCE|SERVICE) (FEE|CHARGE)|MAINTENANCE FEE|SERVICE (FEE|CHARGE)|MAINT FEE|ACCOUNT FEE|MONTHLY FEE|PAPER STATEMENT FEE/, name: 'Monthly account fee',
    tip: 'Ask what waives it (direct deposit, minimum balance, e-statements) or ask to switch to a no-fee account. Many credit unions and online banks charge nothing.' },
  { id: 'foreign', re: /FOREIGN (TRANSACTION|TRANS|EXCHANGE|CURRENCY)|INTL (TRANSACTION|TRANS|SERVICE)? ?FEE|INTERNATIONAL (TRANSACTION )?FEE|FX FEE|CROSS[- ]BORDER/, name: 'Foreign transaction fee',
    tip: 'Usually about 3%. Use a card without foreign transaction fees abroad or for overseas websites.' },
  { id: 'atm', re: /ATM (FEE|SURCHARGE)|NON-?\w* ?ATM|ATM WITHDRAWAL FEE|OUT[- ]OF[- ]NETWORK ATM/, name: 'ATM fee',
    tip: 'Use in-network ATMs, or ask your bank whether it reimburses other banks’ ATM fees.' },
  { id: 'late', re: /LATE (PAYMENT )?(FEE|CHARGE)|LATE FEE|PAST DUE FEE/, name: 'Late fee',
    tip: 'A first late fee is commonly waived if you call and ask. Then set up autopay for the minimum payment.' },
  { id: 'interest', re: /INTEREST CHARGE|PURCHASE INTEREST|FINANCE CHARGE|INTEREST ON PURCHASES|CASH ADVANCE INTEREST/, name: 'Interest charge',
    tip: 'Paying the full statement balance avoids purchase interest. If it was a one-off, ask for a one-time interest refund.' },
  { id: 'annual', re: /ANNUAL (MEMBERSHIP )?FEE|MEMBERSHIP FEE/, name: 'Card annual fee',
    tip: 'Call and ask for a retention offer or a downgrade to a no-annual-fee card. Downgrading keeps your credit history.' },
  { id: 'wire', re: /WIRE (TRANSFER )?FEE|TRANSFER FEE|STOP PAYMENT FEE|CASH ADVANCE FEE|BALANCE TRANSFER FEE/, name: 'Transfer / service fee',
    tip: 'Ask whether there is a free way to do this next time, and request a one-time waiver.' },
];

// ---- Descriptor cleaning ---------------------------------------------------------------

const PREFIXES = [
  // Payment rails outside the US: India (UPI-JIO…, NEFT CR-…, ACH D- …, BIL/ONL/…) and Europe
  // (SEPA-LASTSCHRIFT, KARTENZAHLUNG, PRLV SEPA, ADEUDO, ADDEBITO SDD). Before the US ones, so
  // "ACH D-" isn't read as "ACH" + "D-".
  /^(UPI|NEFT|IMPS|RTGS|NACH|ECS|ACH [DC]|BIL|ONL|INB|MMT)(?: ?(?:CR|DR))?\s*[-/:]\s*/,
  /^\d{9,}\s*[-/:]\s*/,
  /^(SEPA[- ]?LASTSCHRIFT|SEPA[- ]?BASISLASTSCHRIFT|LASTSCHRIFT|KARTENZAHLUNG|KARTENZAHLUNG\/-ABRECHNUNG|FOLGELASTSCHRIFT|ERSTLASTSCHRIFT|PRLV SEPA|PRELEVEMENT|CARTE [0-9X*]{4,}|ADEUDO RECIBO|ADEUDO|RECIBO|ADDEBITO SDD|ADDEBITO DIRETTO|INCASSO|SDD)\s+/,
  /^(POS|DEBIT|DBT|CHECKCARD|CHECK CARD|CHKCARD|PURCHASE|PURCH|RECURRING|RECUR|ACH|ONLINE|WEB|VISA|MC|MASTERCARD|PREAUTHORIZED|PRE-AUTH|PREAUTH|POINT OF SALE|CARD|SALE|DEBIT CARD|POS DEBIT|POS PURCHASE|EXTERNAL WITHDRAWAL|ACH DEBIT|ACH WITHDRAWAL|ELECTRONIC|DDA|BILL PAYMENT|AUTOMATIC PAYMENT|AUTO PAY|AUTOPAY|PMT|PAYMENT TO|TST\*|SQ \*|SP \*|PY \*|DD \*|IN \*|PP\*|SQU\*)\s*/,
  /^PURCHASE AUTHORIZED ON \d{1,2}\/\d{1,2}\s*/,
  /^(RECURRING PAYMENT )?(AUTHORIZED|AUTH) ON( \d{1,2}\/\d{1,2})?\s*/,
  /^(NON-PIN|PIN) PURCHASE\s*/,
  /^\d{1,2}\/\d{1,2}\s+/,
  /^(XX+|\*+)\d{2,}\s*/,
];

/** Turn a messy statement line into a stable, readable merchant key. */
export function cleanDescriptor(desc) {
  let s = String(desc || '').toUpperCase().normalize('NFKC');
  s = s.replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of PREFIXES) {
      const next = s.replace(re, '');
      if (next !== s) { s = next.trim(); changed = true; }
    }
  }
  let via = null;
  const pp = s.match(/^PAYPAL\s*\*\s*(.+)$/);
  if (pp) { via = 'PayPal'; s = pp[1]; }
  s = s
    .replace(/\b\d{3}[-. ]?\d{3}[-. ]?\d{4}\b/g, ' ')        // phone numbers
    .replace(/\bWWW\./g, '')
    .replace(/[^\s/]+@[A-Z][A-Z.]*/g, ' ')                      // UPI handles like netflix@icici
    .replace(/\*[A-Z0-9]{5,}\b/g, ' ')                        // *2K4LM93 reference codes
    .replace(/#\s?\d+/g, ' ')                                 // store numbers
    .replace(/\b[A-Z]*\d[A-Z\d]{5,}\b/g, ' ')                 // long alphanumeric ids
    .replace(/\b\d{4,}\b/g, ' ')                              // long numbers
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ')        // embedded dates
    .replace(/\b[A-Z]\d{5,}\b/g, ' ')                         // card-network ids like S38630
    .replace(/\s+/g, ' ').trim()
    .replace(/\s(CA|NY|TX|FL|WA|IL|MA|NJ|GA|NC|VA|PA|OH|MI|AZ|CO|OR|MN|UT|NV|TN|MD|WI|MO|IN|SC|AL|LA|KY|OK|CT|IA|MS|AR|KS|NM|NE|ID|WV|HI|NH|ME|RI|MT|DE|SD|ND|AK|VT|DC|GB|IE|NL|LU|US|USA)$/g, '')
    .replace(/[^A-Z0-9&+.' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { text: s, via };
}

/**
 * Name a plan tier from what was charged, e.g. Claude $216.50 -> "Max 20x" (with ~8% sales tax).
 * Tolerates 0-16% tax on top of list price. Returns null when nothing fits.
 */
export function matchPlan(merchant, amount, cadenceId) {
  if (!merchant || !merchant.plans || !(amount > 0)) return null;
  const yearly = cadenceId === 'annual';
  let best = null;
  for (const p of merchant.plans) {
    if (!!p.yearly !== yearly) continue;
    const ratio = amount / p.price;
    if (ratio < 0.985 || ratio > 1.165) continue;
    const score = Math.abs(ratio - 1);
    if (!best || score < best.score) best = { name: p.name, price: p.price, score, taxed: ratio > 1.005 };
  }
  return best ? { name: best.name, price: best.price, taxed: best.taxed } : null;
}

export function matchMerchant(desc) {
  const raw = String(desc || '').toUpperCase();
  const { text, via } = cleanDescriptor(raw);
  for (const m of MERCHANTS) {
    if (m.re.test(raw) || m.re.test(text)) return { merchant: m, via, text };
  }
  return { merchant: null, via, text };
}

const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim();
/**
 * For names people type ("Claude", "Claude Max", "disney+") rather than bank descriptors: the
 * descriptor patterns first, then the service's own name as the whole name or its first words.
 */
export function matchMerchantName(name) {
  const hit = matchMerchant(name).merchant;
  if (hit) return hit;
  const n = normName(name);
  if (!n) return null;
  return MERCHANTS.find((m) => { const mn = normName(m.name); return mn.length >= 3 && (n === mn || n.startsWith(mn + ' ')); }) || null;
}

export function matchBiller(desc) {
  const raw = String(desc || '').toUpperCase();
  return BILLERS.find((b) => b.re.test(raw)) || null;
}

export function matchFee(desc) {
  const raw = String(desc || '').toUpperCase();
  return FEE_TYPES.find((f) => f.re.test(raw)) || null;
}

export function isEveryday(desc) { return EVERYDAY.test(String(desc || '').toUpperCase()); }
export function isNonSpend(desc) { return NON_SPEND.test(String(desc || '').toUpperCase()); }

/** A short readable name for an unknown merchant, e.g. "ACME CLOUD STORAGE INC" -> "Acme Cloud Storage". */
export function prettyName(cleanText) {
  const words = cleanText.split(' ').filter((w) => w && !/^(INC|LLC|LTD|CO|CORP|COM|THE|US|USA|BILL|PAYMENT|SUBSCRIPTION|SUBSCR|MEMBERSHIP|RECURRING)$/.test(w));
  const pick = words.slice(0, 3).join(' ').replace(/\.(COM|NET|ORG|IO|CO|APP)\b/g, '') || cleanText.slice(0, 24);
  return pick.toLowerCase().replace(/(^|\s|\.)([a-z])/g, (m, p, c) => p + c.toUpperCase());
}

export function groupKey(cleanText) {
  const words = cleanText.split(' ').filter((w) => w.length > 1 && !/^(INC|LLC|LTD|CO|CORP|THE|BILL|PAYMENT)$/.test(w));
  return words.slice(0, 2).join(' ') || cleanText;
}

export function cancelSearchUrl(name) {
  return 'https://duckduckgo.com/?q=' + encodeURIComponent('how to cancel ' + name + ' subscription official help');
}

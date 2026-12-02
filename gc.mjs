// Prints business_connection updates so you can copy the connection id.
// Usage:  BOT_TOKEN=<your token> node get-connection.js
// Requires Node 18+ and "type": "module" in package.json.

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('Set BOT_TOKEN first (export BOT_TOKEN=...).');
  process.exit(1);
}

const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ allowed_updates: ['business_connection'] }),
});
const body = await res.json();

if (!body.ok) {
  console.error('Error:', body.description);
  process.exit(1);
}

const found = (body.result || []).filter((u) => u.business_connection);
if (!found.length) {
  console.log('No business_connection updates. Remove the bot in Settings -> Telegram Business -> Chatbots, add it again, and rerun right away.');
} else {
  for (const u of found) {
    const c = u.business_connection;
    console.log({
      business_connection_id: c.id,
      owner_user_id: c.user && c.user.id,
      is_enabled: c.is_enabled,
      rights: c.rights,
    });
  }
}

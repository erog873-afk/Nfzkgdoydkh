// Инвентарь NFT-подарков для server.js (Postgres, CommonJS).
// Подарок отправляют на бизнес-аккаунт -> sync() читает его через getBusinessAccountGifts,
// привязывает к отправителю (sender_user.id) -> GET /api/inventory отдаёт его в мини-апе.
// Env: BUSINESS_CONNECTION_ID (обязательно для синка), ALLOW_PAID_TRANSFER=1 (разрешить вывод с оплатой звёздами).
const crypto = require('crypto');

module.exports = function createGifts({ q, botApi, token, connectionId }) {
  const SYNC_MIN_GAP = 15000;
  // Цена продажи одного NFT-подарка в звёздах (env NFT_SELL_PRICE, по умолчанию 24).
  const SELL_PRICE = Math.max(0, Number(process.env.NFT_SELL_PRICE) || 24);
  let lastSync = 0, running = null;

  // Подпись для ссылки на превью: <img> не умеет слать заголовки, а перебирать id нельзя.
  const sign = id => crypto.createHmac('sha256', token).update('gift-img:' + id).digest('hex').slice(0, 16);
  const baseName = n => String(n || '').trim().replace(/-\d+$/, '');

  function mapGift(w) {
    const g = (w && w.gift) || {};
    const sticker = g.model && g.model.sticker;
    const c = g.backdrop && g.backdrop.colors;
    return {
      owned_gift_id: String(w.owned_gift_id),
      collection_id: g.gift_id ? String(g.gift_id) : null,
      gift_name: g.name || null,
      gift_number: Number(g.number) || null,
      model_name: (g.model && g.model.name) || null,
      model_rarity: (g.model && g.model.rarity) || null,
      symbol_name: (g.symbol && g.symbol.name) || null,
      backdrop_name: (g.backdrop && g.backdrop.name) || null,
      // Только thumbnail: полный sticker обычно .tgs, его <img> не покажет.
      thumb_file_id: (sticker && sticker.thumbnail && sticker.thumbnail.file_id) || null,
      backdrop_colors: c ? JSON.stringify({ center: c.center_color, edge: c.edge_color, symbol: c.symbol_color, text: c.text_color }) : null,
      can_transfer: !!w.can_be_transferred,
      transfer_stars: Number(w.transfer_star_count) || 0,
      next_transfer_at: w.next_transfer_date ? Number(w.next_transfer_date) * 1000 : null,
      depositor_id: w.sender_user && w.sender_user.id ? String(w.sender_user.id) : null
    };
  }

  const UPSERT = `
    INSERT INTO ma_nft_items (owned_gift_id, collection_id, gift_name, gift_number, model_name, model_rarity,
      symbol_name, backdrop_name, thumb_file_id, backdrop_colors, can_transfer, transfer_stars, next_transfer_at, depositor_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (owned_gift_id) DO UPDATE SET
      thumb_file_id    = COALESCE(EXCLUDED.thumb_file_id, ma_nft_items.thumb_file_id),
      backdrop_colors  = COALESCE(EXCLUDED.backdrop_colors, ma_nft_items.backdrop_colors),
      can_transfer     = EXCLUDED.can_transfer,
      transfer_stars   = EXCLUDED.transfer_stars,
      next_transfer_at = EXCLUDED.next_transfer_at,
      depositor_id     = CASE WHEN ma_nft_items.status = 'GONE' THEN EXCLUDED.depositor_id
                              ELSE COALESCE(ma_nft_items.depositor_id, EXCLUDED.depositor_id) END,
      status           = CASE WHEN ma_nft_items.status = 'GONE' THEN 'IN_VAULT' ELSE ma_nft_items.status END,
      updated_at       = now()`;

  // Читает все уникальные подарки бизнес-аккаунта и сохраняет их. Безопасно вызывать часто.
  async function sync() {
    if (!connectionId) return { skipped: 'BUSINESS_CONNECTION_ID не задан' };
    let offset = '', complete = false;
    const seen = [];
    for (let page = 0; page < 50; page++) {
      const res = await botApi('getBusinessAccountGifts', {
        business_connection_id: connectionId, exclude_from_blockchain: true, limit: 100, ...(offset ? { offset } : {})
      });
      const list = res.gifts || [];
      for (const w of list) {
        if (!w || w.type !== 'unique' || !w.owned_gift_id) continue; // обычные подарки пропускаем
        const r = mapGift(w);
        seen.push(r.owned_gift_id);
        await q(UPSERT, [r.owned_gift_id, r.collection_id, r.gift_name, r.gift_number, r.model_name, r.model_rarity,
          r.symbol_name, r.backdrop_name, r.thumb_file_id, r.backdrop_colors, r.can_transfer, r.transfer_stars,
          r.next_transfer_at, r.depositor_id]);
      }
      offset = res.next_offset || '';
      if (!offset || !list.length) { complete = true; break; }
    }
    // Подарок, которого больше нет на аккаунте (передали вне приложения), помечаем GONE.
    // Только после полного обхода и только если Telegram вернул хоть что-то: пустой ответ может быть сбоем.
    if (complete && seen.length) {
      await q("UPDATE ma_nft_items SET status = 'GONE', updated_at = now() WHERE status = 'IN_VAULT' AND NOT (owned_gift_id = ANY($1))", [seen]);
    }
    return { total: seen.length, complete };
  }

  async function maybeSync() {
    if (!connectionId || Date.now() - lastSync < SYNC_MIN_GAP) return;
    running = running || sync().catch(e => console.log('[gifts] sync:', e.message)).finally(() => { lastSync = Date.now(); running = null; });
    await running;
  }

  // Формат под готовый фронт: GET /api/inventory -> { gifts: [{ id, name, image, num }] }
  async function list(uid) {
    await maybeSync();
    const rows = (await q("SELECT * FROM ma_nft_items WHERE depositor_id = $1 AND status = 'IN_VAULT' ORDER BY id DESC", [String(uid)])).rows;
    const now = Date.now();
    return rows.map(r => ({
      id: String(r.id),
      name: baseName(r.gift_name) || 'Gift',
      num: r.gift_number || null,
      image: r.thumb_file_id ? `/api/gift-image/${r.id}?s=${sign(r.id)}` : '',
      price: SELL_PRICE,
      transferable: !!r.can_transfer && !(r.next_transfer_at && Number(r.next_transfer_at) > now),
      nextTransferAt: r.next_transfer_at ? Number(r.next_transfer_at) : null
    }));
  }

  // Превью: GET /api/gift-image/<id>?s=<подпись>. Токен бота наружу не уходит.
  async function image(url, res) {
    const fail = c => { res.writeHead(c, { 'Content-Type': 'text/plain' }); res.end(); };
    const m = url.pathname.match(/^\/api\/gift-image\/(\d+)$/);
    if (!m) return fail(404);
    const given = Buffer.from(url.searchParams.get('s') || ''), want = Buffer.from(sign(m[1]));
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return fail(403);
    try {
      const row = (await q('SELECT thumb_file_id FROM ma_nft_items WHERE id = $1', [m[1]])).rows[0];
      if (!row || !row.thumb_file_id) return fail(404);
      const f = await botApi('getFile', { file_id: row.thumb_file_id });
      const r = await fetch(`https://api.telegram.org/file/bot${token}/${f.file_path}`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return fail(404);
      const ext = String(f.file_path).split('.').pop().toLowerCase();
      const type = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { console.log('[gifts] image:', e.message); fail(404); }
  }

  // Вывод: только тот, кто прислал подарок, и только один раз (атомарный захват статуса).
  async function withdraw(uid, itemId) {
    const r = await q("UPDATE ma_nft_items SET status = 'WITHDRAWING', updated_at = now() WHERE id = $1 AND depositor_id = $2 AND status = 'IN_VAULT' RETURNING owned_gift_id, can_transfer, transfer_stars, next_transfer_at",
      [itemId, String(uid)]);
    const row = r.rows[0];
    if (!row) throw new Error('Подарок не найден или уже выводится');
    const revert = () => q("UPDATE ma_nft_items SET status = 'IN_VAULT', updated_at = now() WHERE id = $1", [itemId]);
    if (!connectionId) { await revert(); throw new Error('Вывод не настроен'); }
    if (!row.can_transfer) { await revert(); throw new Error('Telegram пока не разрешает передачу этого подарка'); }
    if (row.next_transfer_at && Number(row.next_transfer_at) > Date.now()) {
      await revert(); throw new Error('Вывод на паузе до ' + new Date(Number(row.next_transfer_at)).toLocaleString('ru-RU'));
    }
    if (row.transfer_stars > 0 && process.env.ALLOW_PAID_TRANSFER !== '1') {
      await revert(); throw new Error('Для вывода этого подарка нужна оплата звёздами');
    }
    try {
      await botApi('transferGift', {
        business_connection_id: connectionId, owned_gift_id: row.owned_gift_id, new_owner_chat_id: Number(uid),
        ...(row.transfer_stars > 0 ? { star_count: row.transfer_stars } : {})
      });
    } catch (e) { await revert(); throw e; }
    // Если этот UPDATE упадёт после успешной передачи, статус останется WITHDRAWING: повторно вывести нельзя.
    await q("UPDATE ma_nft_items SET status = 'WITHDRAWN', updated_at = now() WHERE id = $1", [itemId]);
    return { ok: true };
  }

  // Продажа: подарок остаётся на бизнес-аккаунте (статус SOLD), пользователю начисляются звёзды.
  // Всё одним запросом, поэтому статус и баланс меняются вместе, и повторно продать нельзя.
  async function sell(uid, itemId) {
    const r = await q(`
      WITH it AS (
        UPDATE ma_nft_items SET status = 'SOLD', updated_at = now()
        WHERE id = $1 AND depositor_id = $2 AND status = 'IN_VAULT' RETURNING id
      ), u AS (
        UPDATE ma_users SET stars = stars + $3, updated_at = now()
        WHERE id = $2 AND EXISTS (SELECT 1 FROM it) RETURNING stars
      ), l AS (
        INSERT INTO ma_stars_log (user_id, delta, reason, ref)
        SELECT $2, $3, 'nft_sell', (SELECT id::text FROM it) FROM it RETURNING 1
      )
      SELECT (SELECT count(*) FROM it) AS sold, (SELECT stars FROM u) AS stars`,
      [itemId, String(uid), SELL_PRICE]);
    const row = r.rows[0];
    if (!row || !Number(row.sold)) throw new Error('Подарок не найден или уже продан');
    return { ok: true, price: SELL_PRICE, stars: Number(row.stars) };
  }

  function start() {
    if (!connectionId) { console.log('[gifts] BUSINESS_CONNECTION_ID не задан: синк подарков выключен'); return; }
    maybeSync();
    setInterval(maybeSync, 60000).unref();
  }

  return { sync, list, image, withdraw, sell, start, mapGift };
};

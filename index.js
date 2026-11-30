// WhatsApp Sound Sticker Bot — built from scratch (Baileys + FFmpeg).
// Kirim video dengan caption .a ke nomor bot -> bot balas stiker animasi bersuara.
// Caption .s -> stiker biasa tanpa suara.
// Login: QR di terminal, atau pairing code kalau PAIRING_NUMBER diisi.
// WARNING: bot WhatsApp unofficial (Baileys). Akun bisa di-ban WhatsApp.
// Pakai nomor kedua / nomor yang rela hilang, bukan nomor utama.
// Bungkam spam decrypt libsignal ("Failed to decrypt... Bad MAC") —
// itu pesan lama/grup yang kuncinya sudah tidak cocok, bukan bot rusak.
// libsignal menulisnya langsung lewat console.error, jadi logger
// Baileys yang silent tidak mempan; filter di sini.
const _consoleError = console.error.bind(console)
console.error = (...args) => {
  const text = args.map((a) => (a && a.stack) || String(a)).join(' ')
  if (/Failed to decrypt|Bad MAC|SessionCipher|session_cipher/i.test(text)) return
  _consoleError(...args)
}

const fs = require('fs')
const path = require('path')
const pino = require('pino')
const qrcode = require('qrcode-terminal')
const {
  default: makeWASocket,
  useMultiFileAuthState,
  downloadMediaMessage,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  DisconnectReason,
} = require('@whiskeysockets/baileys')
const { applySoundStickerPatch } = require('./sound-patch')
const { probeDuration, hasAudio, makeSticker, makeAudio, makeImageSticker } = require('./convert')

applySoundStickerPatch()

// --- tiny .env loader (no extra dependency) ---
const envFile = path.join(__dirname, '.env')
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2]
  }
}

const SOUND_COMMAND = process.env.SOUND_COMMAND || '.a'
const PLAIN_COMMAND = process.env.PLAIN_COMMAND || '.s'
const MAX_SECONDS = parseInt(process.env.MAX_SECONDS || '25', 10)
const PAIRING_NUMBER = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '')
const TMP = path.join(__dirname, 'tmp')
fs.mkdirSync(TMP, { recursive: true })

async function sendSoundSticker(sock, jid, webpPath, oggPath, duration, quoted) {
  const webp = fs.readFileSync(webpPath)
  const ogg = fs.readFileSync(oggPath)
  // Upload both media, then build one StickerMessage carrying the AudioMessage.
  const stickerMedia = await prepareWAMessageMedia(
    { sticker: webp },
    { upload: sock.waUploadToServer },
  )
  const audioMedia = await prepareWAMessageMedia(
    { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: false },
    { upload: sock.waUploadToServer },
  )
  const stickerMessage = {
    ...stickerMedia.stickerMessage,
    isAnimated: true,
    audioMessage: audioMedia.audioMessage,
  }
  // Make sure the audio length matches the sticker.
  if (stickerMessage.audioMessage) stickerMessage.audioMessage.seconds = Math.round(duration)
  const waMsg = generateWAMessageFromContent(
    jid,
    { stickerMessage },
    { quoted },
  )
  await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id })
}

async function handleImage(sock, msg) {
  const jid = msg.key.remoteJid
  const imageMsg = msg.message.imageMessage
  if (!imageMsg) return
  const caption = (imageMsg.caption || '').trim()
  // Foto cuma bisa jadi stiker biasa (.s); .a butuh audio, jadi foto .a
  // diperlakukan sama seperti .s.
  if (!caption.startsWith(PLAIN_COMMAND) && !caption.startsWith(SOUND_COMMAND)) return
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const input = path.join(TMP, `${id}.jpg`)
  const webp = path.join(TMP, `${id}.webp`)
  try {
    const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger: pino({ level: 'silent' }) })
    fs.writeFileSync(input, buf)
    const sticker = await makeImageSticker(input, webp)
    await sock.sendMessage(jid, { sticker: fs.readFileSync(webp) }, { quoted: msg })
    console.log(`[STICKER] ${id} image ok, ${(sticker.size / 1024).toFixed(0)} KB`)
  } catch (e) {
    console.log('[ERROR]', e.message)
    try { await sock.sendMessage(jid, { text: `Gagal bikin stiker: ${e.message}` }, { quoted: msg }) } catch {}
  } finally {
    for (const f of [input, webp]) { try { fs.unlinkSync(f) } catch {} }
  }
}

async function handleVideo(sock, msg) {
  const jid = msg.key.remoteJid
  const videoMsg = msg.message.videoMessage
  if (!videoMsg) return
  const caption = (videoMsg.caption || '').trim()
  const withSound = caption.startsWith(SOUND_COMMAND)
  const plain = caption.startsWith(PLAIN_COMMAND)
  if (!withSound && !plain) return

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const input = path.join(TMP, `${id}.mp4`)
  const webp = path.join(TMP, `${id}.webp`)
  const ogg = path.join(TMP, `${id}.ogg`)
  try {
    const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger: pino({ level: 'silent' }) })
    fs.writeFileSync(input, buf)
    if (withSound && !(await hasAudio(input))) {
      await sock.sendMessage(jid, { text: 'Video ini nggak ada suaranya, kirim video yang ada audionya ya. Kalau mau stiker tanpa suara, pakai caption .s' }, { quoted: msg })
      return
    }
    const fullDur = await probeDuration(input)
    const dur = Math.min(fullDur || MAX_SECONDS, MAX_SECONDS)
    const sticker = await makeSticker(input, webp, dur, MAX_SECONDS)
    if (plain) {
      await sock.sendMessage(jid, { sticker: fs.readFileSync(webp) }, { quoted: msg })
      console.log(`[STICKER] ${id} plain ok, ${(sticker.size / 1024).toFixed(0)} KB, ${sticker.duration}s, fps ${sticker.fps}`)
      return
    }
    await makeAudio(input, ogg, sticker.duration)
    try {
      await sendSoundSticker(sock, jid, webp, ogg, sticker.duration, msg)
      console.log(`[STICKER] ${id} ok, ${(sticker.size / 1024).toFixed(0)} KB, ${sticker.duration}s, fps ${sticker.fps}`)
    } catch (e) {
      // Fallback: stiker biasa + audio terpisah, biar tetap kepakai.
      console.log('[STICKER] sound send failed, fallback to sticker + audio:', e.message)
      await sock.sendMessage(jid, { sticker: fs.readFileSync(webp) }, { quoted: msg })
      await sock.sendMessage(jid, { audio: fs.readFileSync(ogg), mimetype: 'audio/ogg; codecs=opus', ptt: false }, { quoted: msg })
      await sock.sendMessage(jid, { text: 'Stiker bersuara gagal digabung (WhatsApp kamu mungkin versi lama), jadi aku kirim stiker + suaranya terpisah.' }, { quoted: msg })
    }
  } catch (e) {
    console.log('[ERROR]', e.message)
    try { await sock.sendMessage(jid, { text: `Gagal bikin stiker: ${e.message}` }, { quoted: msg }) } catch {}
  } finally {
    for (const f of [input, webp, ogg]) { try { fs.unlinkSync(f) } catch {} }
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, 'session'))
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['WaStickerBot', 'Chrome', '1.0'],
  })
  sock.ev.on('creds.update', saveCreds)
  let alreadyOpen = false

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u
    if (qr) {
      console.log('[LOGIN] Scan QR di bawah pakai WhatsApp > Linked devices > Link a device')
      qrcode.generate(qr, { small: true })
    }
    if (connection === 'open') {
      alreadyOpen = true
      console.log('[LOGIN] Terhubung sebagai', sock.user?.id)
      console.log(`[READY] Kirim video dengan caption ${SOUND_COMMAND} (bersuara) atau ${PLAIN_COMMAND} (tanpa suara) ke nomor ini. Max ${MAX_SECONDS} detik.`)
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      console.log('[CONN] Terputus, kode', code)
      if (code !== DisconnectReason.loggedOut) {
        // Kalau belum ter-link, beri waktu lebih lama supaya pairing code
        // yang tampil tidak cepat ganti sebelum sempat dimasukkan.
        const delay = state.creds.registered ? 5000 : 15000
        console.log(`[CONN] Nyambung lagi dalam ${delay / 1000} detik… (kode baru akan muncul kalau belum ter-link)`)
        setTimeout(start, delay)
      } else {
        console.log('[CONN] Logged out. Hapus folder session/ lalu jalankan lagi untuk link ulang.')
      }
    }
  })

  // Pairing code (tanpa kamera): isi PAIRING_NUMBER=62812xxxx di .env
  // Jangan minta pairing code kalau sudah terhubung (lewat QR) — minta
  // pairing code sesudah ter-link bisa menendang sesi sampai logout 401.
  // Cek dari 3 sumber, karena flag registered di memori bisa ketinggalan:
  // sock.user, event open, dan file session/creds.json di disk.
  const credsFile = path.join(__dirname, 'session', 'creds.json')
  const isRegisteredNow = () => {
    if (alreadyOpen || sock.user) return true
    if (state.creds.registered) return true
    try { return !!JSON.parse(fs.readFileSync(credsFile, 'utf8')).registered } catch { return false }
  }
  if (PAIRING_NUMBER && !state.creds.registered) {
    setTimeout(async () => {
      if (isRegisteredNow()) return
      try {
        const code = await sock.requestPairingCode(PAIRING_NUMBER)
        console.log(`[LOGIN] Pairing code untuk ${PAIRING_NUMBER}: ${code}`)
        console.log('[LOGIN] Di HP: WhatsApp > Linked devices > Link a device > Link with phone number instead, lalu ketik kode itu.')
      } catch (e) { console.log('[LOGIN] Pairing code gagal:', e.message) }
    }, 3000)
  }

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue
      const text = msg.message.conversation || msg.message.extendedTextMessage?.text || ''
      if (msg.message.videoMessage) { await handleVideo(sock, msg); continue }
      if (msg.message.imageMessage) { await handleImage(sock, msg); continue }
      if (text.trim() === '.ping') await sock.sendMessage(msg.key.remoteJid, { text: `Bot stiker jalan ✅ Kirim video + caption ${SOUND_COMMAND} (bersuara) atau ${PLAIN_COMMAND} (tanpa suara)` }, { quoted: msg })
      if (text.trim() === '.help') await sock.sendMessage(msg.key.remoteJid, { text: `Kirim video (max ${MAX_SECONDS} detik) dengan caption ${SOUND_COMMAND} buat stiker bersuara, atau ${PLAIN_COMMAND} buat stiker biasa tanpa suara.` }, { quoted: msg })
    }
  })
}

start().catch((e) => { console.error(e); process.exit(1) })

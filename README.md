# WhatsApp Sound Sticker Bot — buatan sendiri (Baileys + FFmpeg)

Kirim video dengan caption `.a` ke nomor bot, bot balas stiker animasi bersuara.
Caption `.s` = stiker biasa tanpa suara.

## Cara pakai
1. `npm install` (sudah ter-install di server ini)
2. `node index.js`
3. Link nomor WhatsApp:
   - **QR:** scan QR yang muncul di terminal — WhatsApp > Linked devices > Link a device
   - **Pairing code (tanpa kamera):** isi `.env` dengan `PAIRING_NUMBER=62812xxxx`, lalu ketik kode yang muncul di terminal di HP: Linked devices > Link with phone number instead
4. Test: kirim video (max 25 detik, ada suaranya) dengan caption `.a` ke nomor bot, atau chat "Message yourself" kalau nomor bot = nomormu sendiri.

Perintah lain: `.ping`, `.help`

## Setting (.env)
```
PAIRING_NUMBER=62812xxxx
SOUND_COMMAND=.a
PLAIN_COMMAND=.s
MAX_SECONDS=25
```

## Cara kerja
- Video di-download, dipotong max 25 detik, di-crop 1:1 tengah (512x512)
- FFmpeg: video -> WebP animasi 512x512, di bawah 500 KB (coba 20 fps dulu, turun kalau kegedean)
- FFmpeg: audio -> Ogg/Opus 32k, panjang disamain sama stiker
- Stiker + audio dikirim dalam satu StickerMessage — audio ada di protobuf field 26, yang Baileys nggak kenal, jadi `sound-patch.js` nambahin field itu pas encode (tanpa ubah node_modules).
- Kalau kirim gabungan gagal, fallback: stiker biasa + audio terpisah.

## Risiko
Bot WhatsApp unofficial (Baileys). Akun bisa di-ban sementara/permanen oleh WhatsApp.
Pakai nomor kedua / nomor yang rela hilang. Folder `session/` itu sama kayak password — jangan dibagiin.

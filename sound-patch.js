// Sound sticker patch — authored for this bot.
// WhatsApp sound stickers carry a full AudioMessage inside StickerMessage
// as protobuf field 26. Baileys' generated proto does not know that field,
// so we wrap StickerMessage.encode / fromObject at runtime (no node_modules edits).
const { proto } = require('@whiskeysockets/baileys')

function applySoundStickerPatch() {
  const Sticker = proto.Message.StickerMessage
  const Audio = proto.Message.AudioMessage
  if (Sticker.__soundPatchApplied) return
  const origEncode = Sticker.encode
  Sticker.encode = function (m, w) {
    w = origEncode(m, w)
    if (m && m.audioMessage) {
      // tag for field 26, wire type 2 (length-delimited) = (26 << 3) | 2 = 210
      Audio.encode(m.audioMessage, w.uint32(210).fork()).ldelim()
    }
    return w
  }
  const origFromObject = Sticker.fromObject
  Sticker.fromObject = function (d) {
    const m = origFromObject(d)
    if (d && d.audioMessage) {
      m.audioMessage = d.audioMessage instanceof Audio
        ? d.audioMessage
        : Audio.fromObject(d.audioMessage)
    }
    return m
  }
  Sticker.__soundPatchApplied = true
}

module.exports = { applySoundStickerPatch }

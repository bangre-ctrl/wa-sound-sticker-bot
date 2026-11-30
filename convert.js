// FFmpeg helpers — authored for this bot.
// Video -> animated WebP sticker (512x512, <500 KB) + Ogg/Opus audio, same length.
const { execFile } = require('child_process')
const fs = require('fs')

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${cmd} failed: ${stderr || err.message}`))
      resolve(stdout)
    })
  })
}

async function probeDuration(file) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file])
  const d = parseFloat(JSON.parse(out).format.duration || '0')
  return Number.isFinite(d) ? d : 0
}

async function hasAudio(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file])
  return out.trim().length > 0
}

async function makeSticker(input, output, duration, maxSeconds) {
  const dur = Math.min(duration || maxSeconds, maxSeconds)
  // Prioritaskan fps (halus) daripada kualitas per-frame: turunkan
  // quality dulu, fps belakangan. compression_level/method 6 = file
  // lebih kecil di ukuran yang sama, jadi fps tinggi lebih gampang muat.
  const attempts = [
    { fps: 20, q: 30 },
    { fps: 20, q: 25 },
    { fps: 15, q: 35 },
    { fps: 12, q: 40 },
    { fps: 12, q: 30 },
    { fps: 10, q: 40 },
    { fps: 10, q: 30 },
    { fps: 8, q: 40 },
    { fps: 6, q: 40 },
    { fps: 5, q: 30 },
  ]
  for (const a of attempts) {
    await run('ffmpeg', [
      '-y', '-v', 'error', '-i', input, '-t', String(dur),
      '-vf', `scale=512:512:force_original_aspect_ratio=increase,fps=${a.fps},crop=512:512,format=rgba`,
      '-c:v', 'libwebp_anim', '-loop', '0', '-lossless', '0',
      '-compression_level', '4', '-method', '4', '-q:v', String(a.q),
      '-pix_fmt', 'rgba', output,
    ])
    const size = fs.statSync(output).size
    if (size < 500 * 1024) return { file: output, size, fps: a.fps, duration: dur }
  }
  const size = fs.statSync(output).size
  return { file: output, size, fps: 5, duration: dur }
}

async function makeAudio(input, output, duration) {
  await run('ffmpeg', [
    '-y', '-v', 'error', '-i', input, '-t', String(duration),
    '-vn', '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', output,
  ])
  return output
}

async function makeImageSticker(input, output) {
  await run('ffmpeg', [
    '-y', '-v', 'error', '-i', input,
    '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba',
    '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '4', '-method', '4', '-q:v', '80',
    '-pix_fmt', 'rgba', output,
  ])
  const size = fs.statSync(output).size
  return { file: output, size }
}

module.exports = { probeDuration, hasAudio, makeSticker, makeAudio, makeImageSticker }

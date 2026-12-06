import type { MusicTrack } from '../types';

function encodeWavFromAudioBuffer(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);

  function writeString(offset: number, str: string) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

function scheduleTone(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freq: number,
  start: number,
  duration: number,
  type: OscillatorType,
  peakGain: number
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.04, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

function scheduleKick(ctx: OfflineAudioContext, dest: AudioNode, start: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(135, start);
  osc.frequency.exponentialRampToValueAtTime(42, start + 0.12);
  gain.gain.setValueAtTime(0.32, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(start);
  osc.stop(start + 0.17);
}

function scheduleRimOrHat(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  start: number,
  highpassHz: number,
  duration: number,
  peakGain: number
) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = highpassHz;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(peakGain, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  src.start(start);
  src.stop(start + duration + 0.01);
}

async function renderTrackWavUrl(config: {
  durationSec: number;
  bpm: number;
  chords: number[][];
  bassNotes: number[];
  leadNotes: number[];
}): Promise<string> {
  const sampleRate = 22050;
  const length = sampleRate * config.durationSec;
  const ctx = new OfflineAudioContext(2, length, sampleRate);

  const master = ctx.createGain();
  master.gain.value = 0.78;
  master.connect(ctx.destination);

  // White noise buffer for crisp percussion
  const noiseBuffer = ctx.createBuffer(1, Math.floor(sampleRate * 0.2), sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noiseData.length; i++) {
    noiseData[i] = Math.random() * 2 - 1;
  }

  const beatSec = 60 / config.bpm;
  const totalBeats = Math.floor(config.durationSec / beatSec);
  const beatsPerBar = 4;

  for (let beat = 0; beat < totalBeats; beat++) {
    const t = beat * beatSec;
    const barIdx = Math.floor(beat / beatsPerBar) % config.chords.length;
    const chord = config.chords[barIdx];
    const bassFreq = config.bassNotes[barIdx];

    // Warm electric piano chord on bar downbeat and syncopated push
    if (beat % beatsPerBar === 0 || beat % beatsPerBar === 2) {
      chord.forEach((f) => {
        scheduleTone(ctx, master, f, t, beatSec * 1.75, 'triangle', 0.065);
        scheduleTone(ctx, master, f * 2, t, beatSec * 1.1, 'sine', 0.02);
      });
    }

    // Melodic bass pulse
    if (beat % 2 === 0) {
      scheduleTone(ctx, master, bassFreq, t, beatSec * 0.85, 'sine', 0.22);
    } else {
      scheduleTone(ctx, master, bassFreq * 1.5, t + beatSec * 0.5, beatSec * 0.35, 'sine', 0.12);
    }

    // Groove kick & shaker/hat
    if (beat % 2 === 0) {
      scheduleKick(ctx, master, t);
    }
    if (beat % 4 === 3) {
      scheduleKick(ctx, master, t + beatSec * 0.5);
    }
    scheduleRimOrHat(ctx, master, noiseBuffer, t + beatSec * 0.5, 5500, 0.06, 0.055);
    scheduleRimOrHat(ctx, master, noiseBuffer, t, 7500, 0.035, 0.03);

    // Lead melody line
    const leadFreq = config.leadNotes[beat % config.leadNotes.length];
    if (leadFreq > 0) {
      scheduleTone(ctx, master, leadFreq, t, beatSec * 0.65, 'sine', 0.085);
    }
  }

  const rendered = await ctx.startRendering();
  const blob = encodeWavFromAudioBuffer(rendered);
  return URL.createObjectURL(blob);
}

let cachedBuiltInTracks: MusicTrack[] | null = null;

export async function getBuiltInMusicTracks(): Promise<MusicTrack[]> {
  if (cachedBuiltInTracks) return cachedBuiltInTracks;

  // Track 1: Sundaywise Music (Always first in playlist)
  const sundaywiseUrl = await renderTrackWavUrl({
    durationSec: 24,
    bpm: 100,
    chords: [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0], // Am7
      [174.61, 220.0, 261.63, 349.23], // Fmaj7
      [196.0, 246.94, 293.66, 392.0], // G6
    ],
    bassNotes: [65.41, 55.0, 87.31, 98.0],
    leadNotes: [523.25, 0, 659.25, 587.33, 523.25, 440.0, 0, 392.0, 440.0, 523.25, 0, 587.33],
  });

  // Track 2: Dangerous Love - Sundaywise
  const dangerousLoveUrl = await renderTrackWavUrl({
    durationSec: 22,
    bpm: 106,
    chords: [
      [220.0, 261.63, 329.63, 415.3], // Am(maj7)
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 392.0], // G6
      [164.81, 207.65, 246.94, 329.63], // E7
    ],
    bassNotes: [55.0, 87.31, 98.0, 82.41],
    leadNotes: [659.25, 622.25, 523.25, 0, 440.0, 523.25, 659.25, 0, 587.33, 523.25, 493.88, 0],
  });

  // Track 3: Peace of Mind - Sundaywise
  const peaceOfMindUrl = await renderTrackWavUrl({
    durationSec: 24,
    bpm: 88,
    chords: [
      [174.61, 220.0, 261.63, 349.23], // Fmaj7
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [293.66, 349.23, 440.0, 523.25], // Dm7
      [196.0, 246.94, 293.66, 349.23], // G7
    ],
    bassNotes: [87.31, 65.41, 73.42, 98.0],
    leadNotes: [440.0, 0, 523.25, 587.33, 523.25, 0, 392.0, 440.0, 523.25, 0, 440.0, 349.23],
  });

  // Track 4: Why - Sundaywise
  const whyUrl = await renderTrackWavUrl({
    durationSec: 22,
    bpm: 96,
    chords: [
      [293.66, 349.23, 440.0, 523.25], // Dm7
      [220.0, 261.63, 329.63, 392.0], // Am7
      [233.08, 293.66, 349.23, 440.0], // Bbmaj7
      [196.0, 246.94, 293.66, 392.0], // G6
    ],
    bassNotes: [73.42, 55.0, 58.27, 98.0],
    leadNotes: [587.33, 0, 523.25, 440.0, 466.16, 0, 440.0, 392.0, 440.0, 523.25, 0, 587.33],
  });

  const mangoHorizonUrl = await renderTrackWavUrl({
    durationSec: 20,
    bpm: 108,
    chords: [
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 349.23], // G6
      [220.0, 261.63, 329.63, 440.0], // Am
      [261.63, 329.63, 392.0, 523.25], // C
    ],
    bassNotes: [87.31, 98.0, 55.0, 65.41],
    leadNotes: [659.25, 587.33, 523.25, 0, 587.33, 659.25, 783.99, 0],
  });

  cachedBuiltInTracks = [
    {
      id: 'sundaywise_music',
      title: 'Sundaywise Music',
      artist: 'Sundaywise',
      artistId: 'sundaywise',
      uploaderId: 'alaja-system',
      uploaderHandle: 'sundaywise',
      audioUrl: sundaywiseUrl,
      durationSec: 24,
      isBuiltIn: true,
    },
    {
      id: 'dangerous_love',
      title: 'Dangerous Love',
      artist: 'Sundaywise',
      artistId: 'sundaywise',
      uploaderId: 'alaja-system',
      uploaderHandle: 'sundaywise',
      audioUrl: dangerousLoveUrl,
      durationSec: 22,
      isBuiltIn: true,
    },
    {
      id: 'peace_of_mind',
      title: 'Peace of Mind',
      artist: 'Sundaywise',
      artistId: 'sundaywise',
      uploaderId: 'alaja-system',
      uploaderHandle: 'sundaywise',
      audioUrl: peaceOfMindUrl,
      durationSec: 24,
      isBuiltIn: true,
    },
    {
      id: 'why',
      title: 'Why',
      artist: 'Sundaywise',
      artistId: 'sundaywise',
      uploaderId: 'alaja-system',
      uploaderHandle: 'sundaywise',
      audioUrl: whyUrl,
      durationSec: 22,
      isBuiltIn: true,
    },
    {
      id: 'builtin-mango-horizon',
      title: 'Golden Mango Horizon',
      artist: 'ALAJA Studio',
      uploaderId: 'alaja-system',
      uploaderHandle: 'alaja',
      audioUrl: mangoHorizonUrl,
      durationSec: 20,
      isBuiltIn: true,
    },
  ];

  return cachedBuiltInTracks;
}


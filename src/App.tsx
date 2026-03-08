/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useRef, useEffect, useMemo } from 'react';
import { Volume2, VolumeX, Play, Square, Settings2, Mic, MicOff, Activity, Monitor } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { LineChart, Line, ResponsiveContainer, YAxis } from 'recharts';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const getNoteFromFrequency = (freq: number) => {
  if (!freq || freq <= 0) return '---';
  const noteNum = 12 * (Math.log(freq / 440) / Math.log(2));
  const roundedNote = Math.round(noteNum) + 69;
  const octave = Math.floor(roundedNote / 12) - 1;
  const noteIndex = ((roundedNote % 12) + 12) % 12; // Handle negative modulo
  return NOTE_NAMES[noteIndex] + octave;
};

export default function App() {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [frequency, setFrequency] = useState(440);
  const [detectedFreq, setDetectedFreq] = useState<number | null>(null);
  const [volume, setVolume] = useState(0.5);
  const [waveType, setWaveType] = useState<OscillatorType>('sine');
  const [waveformPoints, setWaveformPoints] = useState<{ x: number, y: number }[]>([]);
  
  const audioContextRef = useRef<AudioContext | null>(null);
  const oscillatorRef = useRef<OscillatorNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const microphoneRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const outputAnimationFrameRef = useRef<number | null>(null);

  const initAudio = () => {
    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({
        latencyHint: 'interactive',
        sampleRate: 44100,
      });
    }
  };

  const startTone = () => {
    initAudio();
    if (audioContextRef.current?.state === 'suspended') {
      audioContextRef.current.resume();
    }

    const ctx = audioContextRef.current!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256; // Smaller FFT for visualizer performance

    osc.type = waveType;
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);
    
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + 0.05);

    osc.connect(gain);
    gain.connect(analyser);
    analyser.connect(ctx.destination);

    osc.start();
    
    oscillatorRef.current = osc;
    gainNodeRef.current = gain;
    outputAnalyserRef.current = analyser;
    setIsPlaying(true);
    startOutputVisualizer();
  };

  const startOutputVisualizer = () => {
    if (!outputAnalyserRef.current) return;
    
    const bufferLength = outputAnalyserRef.current.frequencyBinCount;
    const dataArray = new Float32Array(bufferLength);
    
    const update = () => {
      if (!outputAnalyserRef.current) return;
      outputAnalyserRef.current.getFloatTimeDomainData(dataArray);
      
      // Downsample for Recharts performance (take every 2nd or 4th point)
      const points = [];
      for (let i = 0; i < bufferLength; i += 4) {
        points.push({ x: i, y: dataArray[i] });
      }
      setWaveformPoints(points);
      outputAnimationFrameRef.current = requestAnimationFrame(update);
    };
    
    update();
  };

  const stopTone = () => {
    if (outputAnimationFrameRef.current) {
      cancelAnimationFrame(outputAnimationFrameRef.current);
    }
    if (oscillatorRef.current && gainNodeRef.current && audioContextRef.current) {
      const ctx = audioContextRef.current;
      const gain = gainNodeRef.current;
      
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.05);
      
      setTimeout(() => {
        oscillatorRef.current?.stop();
        oscillatorRef.current?.disconnect();
        gainNodeRef.current?.disconnect();
        setIsPlaying(false);
      }, 60);
    }
  };

  const toggleListening = async () => {
    if (isListening) {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      microphoneRef.current?.disconnect();
      setIsListening(false);
      setDetectedFreq(null);
      return;
    }

    try {
      initAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = audioContextRef.current!;
      if (ctx.state === 'suspended') await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      
      analyserRef.current = analyser;
      microphoneRef.current = source;
      setIsListening(true);
      updatePitch();
    } catch (err) {
      console.error('Microphone access denied:', err);
      alert('Per utilizzare il sintonizzatore, consenti l\'accesso al microfono.');
    }
  };

  const updatePitch = () => {
    if (!analyserRef.current) return;
    
    const bufferLength = analyserRef.current.fftSize;
    const buffer = new Float32Array(bufferLength);
    analyserRef.current.getFloatTimeDomainData(buffer);
    
    const pitch = autoCorrelate(buffer, audioContextRef.current!.sampleRate);
    if (pitch !== -1) {
      setDetectedFreq(Math.round(pitch * 10) / 10);
    }
    
    animationFrameRef.current = requestAnimationFrame(updatePitch);
  };

  // Basic autocorrelation algorithm for pitch detection
  const autoCorrelate = (buffer: Float32Array, sampleRate: number) => {
    let SIZE = buffer.length;
    let rms = 0;

    for (let i = 0; i < SIZE; i++) {
      let val = buffer[i];
      rms += val * val;
    }
    rms = Math.sqrt(rms / SIZE);
    if (rms < 0.01) return -1;

    let r1 = 0, r2 = SIZE - 1, thres = 0.2;
    for (let i = 0; i < SIZE / 2; i++) if (Math.abs(buffer[i]) < thres) { r1 = i; break; }
    for (let i = 1; i < SIZE / 2; i++) if (Math.abs(buffer[SIZE - i]) < thres) { r2 = SIZE - i; break; }

    buffer = buffer.slice(r1, r2);
    SIZE = buffer.length;

    let c = new Float32Array(SIZE);
    for (let i = 0; i < SIZE; i++)
      for (let j = 0; j < SIZE - i; j++)
        c[i] = c[i] + buffer[j] * buffer[j + i];

    let d = 0; while (c[d] > c[d + 1]) d++;
    let maxval = -1, maxpos = -1;
    for (let i = d; i < SIZE; i++) {
      if (c[i] > maxval) {
        maxval = c[i];
        maxpos = i;
      }
    }
    let T0 = maxpos;

    let x1 = c[T0 - 1], x2 = c[T0], x3 = c[T0 + 1];
    let a = (x1 + x3 - 2 * x2) / 2;
    let b = (x3 - x1) / 2;
    if (a) T0 = T0 - b / (2 * a);

    return sampleRate / T0;
  };

  const toggleTone = () => {
    if (isPlaying) stopTone();
    else startTone();
  };

  useEffect(() => {
    if (isPlaying && oscillatorRef.current && audioContextRef.current) {
      oscillatorRef.current.frequency.setTargetAtTime(frequency, audioContextRef.current.currentTime, 0.05);
    }
  }, [frequency, isPlaying]);

  useEffect(() => {
    if (isPlaying && gainNodeRef.current && audioContextRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(volume, audioContextRef.current.currentTime, 0.05);
    }
  }, [volume, isPlaying]);

  useEffect(() => {
    if (isPlaying) {
      // Re-start tone to apply new waveform type seamlessly
      stopTone();
      setTimeout(() => startTone(), 70);
    }
  }, [waveType]);

  return (
    <div className="min-h-screen bg-[#E6E6E6] flex items-center justify-center p-4 font-mono select-none">
      <motion.div 
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md bg-[#151619] rounded-[32px] p-8 shadow-2xl border-t border-white/10 relative overflow-hidden"
      >
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-emerald-500/50 to-transparent opacity-50" />
        
        <header className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-white text-xs tracking-[0.2em] uppercase font-bold opacity-80">Audio Processor</h1>
            <p className="text-emerald-500 text-[10px] tracking-widest uppercase mt-1">iPad Audio Engine Active</p>
          </div>
          <div className="flex gap-3">
            <div className={`w-2 h-2 rounded-full ${isPlaying ? 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]' : 'bg-zinc-800'}`} />
            <div className={`w-2 h-2 rounded-full ${isListening ? 'bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.5)]' : 'bg-zinc-800'}`} />
          </div>
        </header>

        {/* Main Display Area */}
        <div className="space-y-4 mb-8">
          {/* Waveform Visualizer (Recharts) */}
          <div className="bg-black/60 rounded-2xl h-32 border border-white/10 relative overflow-hidden group">
            <div className="absolute top-2 left-3 z-10 flex items-center gap-1.5">
              <Monitor size={10} className="text-emerald-500/50" />
              <span className="text-[8px] uppercase tracking-[0.2em] text-zinc-500">Waveform Monitor</span>
            </div>
            
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={waveformPoints}>
                <YAxis domain={[-1, 1]} hide />
                <Line 
                  type="monotone" 
                  dataKey="y" 
                  stroke={isPlaying ? "#10b981" : "#27272a"} 
                  strokeWidth={2} 
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>

            {!isPlaying && (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-[10px] text-zinc-700 uppercase tracking-widest">Signal Offline</span>
              </div>
            )}
          </div>

          {/* Output Display */}
          <div className="bg-black/40 rounded-2xl p-6 border border-white/5 relative">
            <div className="flex flex-col items-center justify-center">
              <span className="text-zinc-500 text-[10px] uppercase tracking-widest mb-2">Reference Output</span>
              <div className="flex items-baseline gap-1">
                <span className="text-white text-5xl font-light tracking-tighter">{frequency}</span>
                <span className="text-emerald-500 text-sm font-bold">Hz</span>
              </div>
            </div>
          </div>

          {/* Input Display (Tuner) */}
          <AnimatePresence>
            {isListening && (
              <motion.div 
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="bg-blue-500/10 rounded-2xl p-6 border border-blue-500/20 overflow-hidden"
              >
                <div className="flex flex-col items-center justify-center">
                  <span className="text-blue-400 text-[10px] uppercase tracking-widest mb-2 flex items-center gap-2">
                    <Activity size={12} /> Detected Pitch
                  </span>
                  <div className="flex flex-col items-center justify-center">
                    <span className="text-white text-6xl font-light tracking-tighter mb-2">
                      {detectedFreq ? getNoteFromFrequency(detectedFreq) : '---'}
                    </span>
                    <div className="flex items-baseline gap-1">
                      <span className="text-blue-400 text-xl font-light tracking-tighter">
                        {detectedFreq || '0'}
                      </span>
                      <span className="text-blue-500 text-xs font-bold uppercase">Hz</span>
                    </div>
                  </div>
                  {detectedFreq && (
                    <div className="w-full mt-4 h-1 bg-zinc-800 rounded-full overflow-hidden">
                      <motion.div 
                        className="h-full bg-blue-500"
                        animate={{ width: `${Math.max(0, Math.min(100, (detectedFreq - 430) * 5))}%` }}
                      />
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Controls */}
        <div className="space-y-6">
          <div className="flex gap-4">
            <button
              onClick={toggleTone}
              className={`flex-1 py-5 rounded-2xl flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
                isPlaying 
                  ? 'bg-zinc-800 text-white border border-white/10' 
                  : 'bg-emerald-500 text-black font-bold'
              }`}
            >
              {isPlaying ? <Square size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
              <span className="uppercase tracking-widest text-[9px] mt-1">{isPlaying ? 'Stop' : 'Play'} A440</span>
            </button>

            <button
              onClick={toggleListening}
              className={`flex-1 py-5 rounded-2xl flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
                isListening 
                  ? 'bg-blue-600 text-white border border-white/10 shadow-[0_0_20px_rgba(37,99,235,0.3)]' 
                  : 'bg-zinc-800 text-zinc-400 border border-white/5'
              }`}
            >
              {isListening ? <Mic size={20} /> : <MicOff size={20} />}
              <span className="uppercase tracking-widest text-[9px] mt-1">{isListening ? 'Listening' : 'Tuner'}</span>
            </button>
          </div>

          {/* Fine Tune Slider */}
          <div className="space-y-3">
            <div className="flex justify-between items-center px-1">
              <label className="text-zinc-500 text-[10px] uppercase tracking-widest">Reference Adjust</label>
              <span className="text-zinc-300 text-xs">{frequency} Hz</span>
            </div>
            <input
              type="range"
              min="430"
              max="450"
              step="0.1"
              value={frequency}
              onChange={(e) => setFrequency(parseFloat(e.target.value))}
              className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
            />
          </div>

          {/* Volume Slider */}
          <div className="space-y-3">
            <div className="flex justify-between items-center px-1">
              <label className="text-zinc-500 text-[10px] uppercase tracking-widest">Master Gain</label>
              <div className="flex items-center gap-2">
                {volume === 0 ? <VolumeX size={12} className="text-zinc-500" /> : <Volume2 size={12} className="text-zinc-500" />}
                <span className="text-zinc-300 text-xs">{Math.round(volume * 100)}%</span>
              </div>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
            />
          </div>

          {/* Waveform Selection */}
          <div className="space-y-3">
            <label className="text-zinc-500 text-[10px] uppercase tracking-widest px-1">Waveform Type</label>
            <div className="flex gap-2 p-1 bg-black/20 rounded-xl border border-white/5">
              {(['sine', 'square', 'sawtooth', 'triangle'] as OscillatorType[]).map((type) => (
                <button
                  key={type}
                  onClick={() => setWaveType(type)}
                  className={`flex-1 py-2 text-[9px] uppercase tracking-tighter rounded-lg transition-all ${
                    waveType === type 
                      ? 'bg-zinc-800 text-emerald-500 border border-white/10 shadow-sm' 
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>
          </div>
        </div>

        <footer className="mt-10 pt-6 border-t border-white/5 flex justify-between items-center opacity-40">
          <div className="flex items-center gap-2">
            <Settings2 size={12} className="text-zinc-400" />
            <span className="text-[9px] uppercase tracking-widest text-zinc-400">iPad Core Audio</span>
          </div>
          <span className="text-[9px] text-zinc-400">v2.0 PRO</span>
        </footer>
      </motion.div>
    </div>
  );
}

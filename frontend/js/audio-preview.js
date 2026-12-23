/* Local audio playback and a waveform decoded from the original file. */
function renderAudioPreview(buffer, {content, signal, onFailure, fileName, mimeType = '', viewState = {}}) {
    if (signal?.aborted) return;
    const lifetime = new AbortController();
    const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, {...options, signal:lifetime.signal});
    const audio = document.createElement('audio');
    audio.preload = 'auto'; audio.hidden = true;
    const url = URL.createObjectURL(new Blob([buffer], {type:mimeType}));
    let disposed = false, peaks = null, animation = 0, waveformStarted = false, scrubbing = false;
    let previousVolume = 1, mediaFailed = false, resizeObserver, restoredPosition = false;
    let waveZoom = Math.max(1,Math.min(8,Number(viewState.zoom) || 1)), waveStart = Math.max(0,Number(viewState.viewStart) || 0);
    const restoredTime = Math.max(0, Number(viewState.time) || 0);
    if (Number.isFinite(viewState.volume)) audio.volume = Math.max(0,Math.min(1,viewState.volume));
    audio.muted = !!viewState.muted; audio.loop = !!viewState.loop;
    audio.defaultPlaybackRate = audio.playbackRate = [0.5,0.75,1,1.25,1.5,1.75,2].includes(viewState.rate) ? viewState.rate : 1;
    previousVolume = audio.volume || 1;
    const card = document.createElement('section'); card.className = 'ws-audio-player';
    card.setAttribute('aria-label', 'Audio preview'); card.tabIndex = 0;
    const header = document.createElement('div'); header.className = 'ws-audio-heading';
    const badge = document.createElement('span'); badge.className = 'ws-audio-badge'; badge.setAttribute('aria-hidden','true');
    badge.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 18V5l11-2v13M9 8l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="16" rx="3" ry="2.5"/></svg>';
    const heading = document.createElement('div'); heading.className = 'ws-audio-title';
    const name = document.createElement('h2'); name.textContent = fileName;
    const details = document.createElement('p'); details.textContent = 'Audio preview · Loading metadata…';
    heading.append(name, details); header.append(badge, heading);
    const wave = document.createElement('div'); wave.className = 'ws-audio-waveform';
    const canvas = document.createElement('canvas'); canvas.setAttribute('aria-hidden','true');
    const waveNote = document.createElement('span'); waveNote.className = 'ws-audio-wave-note'; waveNote.textContent = 'Loading waveform…';
    wave.append(canvas, waveNote);
    const timeline = document.createElement('div'); timeline.className = 'ws-audio-timeline';
    const elapsed = document.createElement('span'); elapsed.textContent = '0:00';
    const seek = document.createElement('input'); seek.type = 'range'; seek.min = 0; seek.max = 0; seek.step = 0.1; seek.value = 0;
    seek.disabled = true; seek.setAttribute('aria-label','Playback position');
    const durationLabel = document.createElement('span'); durationLabel.textContent = '–:––';
    timeline.append(elapsed, seek, durationLabel);
    const controls = document.createElement('div'); controls.className = 'ws-audio-controls';
    const transport = document.createElement('div'); transport.className = 'ws-audio-transport';
    const preferences = document.createElement('div'); preferences.className = 'ws-audio-preferences';
    controls.append(transport, preferences);
    function button(host, label, icon, action, className = '') {
        const el = document.createElement('button'); el.type = 'button'; el.className = 'ws-audio-button ' + className;
        el.title = label; el.setAttribute('aria-label',label); el.innerHTML = icon;
        listen(el,'click',action); host.append(el); return el;
    }
    const waveToolbar = document.createElement('div'); waveToolbar.className = 'ws-audio-wave-toolbar';
    const waveRange = document.createElement('span'); waveRange.textContent = 'Waveform';
    const waveTools = document.createElement('div'); waveTools.className = 'ws-audio-wave-tools';
    waveToolbar.append(waveRange,waveTools);
    const waveMinus = button(waveTools,'Zoom out waveform','−',() => zoomWave(waveZoom/1.5));
    const wavePercent = document.createElement('output'); wavePercent.setAttribute('aria-label','Waveform zoom'); waveTools.append(wavePercent);
    const wavePlus = button(waveTools,'Zoom in waveform','+',() => zoomWave(waveZoom*1.5));
    button(waveTools,'Fit entire track','Fit track',() => { waveStart = 0; zoomWave(1); },'ws-audio-fit');
    const playIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const pauseIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
    const back = button(transport,'Back 10 seconds','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 10a9 9 0 1 1 1 8M3 4v6h6"/></svg><span>10</span>',() => seekTo(audio.currentTime - 10),'ws-audio-skip');
    const play = button(transport,'Play',playIcon,() => void togglePlayback(),'ws-audio-play');
    const forward = button(transport,'Forward 10 seconds','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 10a9 9 0 1 0-1 8M21 4v6h-6"/></svg><span>10</span>',() => seekTo(audio.currentTime + 10),'ws-audio-skip');
    const loop = button(transport,'Loop playback','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m16 3 4 4-4 4M4 11V9a2 2 0 0 1 2-2h14M8 21l-4-4 4-4m12 0v2a2 2 0 0 1-2 2H4"/></svg>',() => { audio.loop = !audio.loop; loop.setAttribute('aria-pressed', String(audio.loop)); saveState(); });
    loop.setAttribute('aria-pressed',String(audio.loop));
    const mute = button(preferences,'Mute','',() => {
        if (audio.muted || audio.volume === 0) { audio.muted = false; if (!audio.volume) audio.volume = previousVolume || 1; }
        else audio.muted = true;
    });
    const volume = document.createElement('input'); volume.type = 'range'; volume.min = 0; volume.max = 1; volume.step = 0.01;
    volume.value = 1; volume.className = 'ws-audio-volume'; volume.setAttribute('aria-label','Volume');
    preferences.append(volume);
    const speedLabel = document.createElement('label'); speedLabel.className = 'ws-audio-speed'; speedLabel.textContent = 'Speed';
    const speed = document.createElement('select'); speed.setAttribute('aria-label','Playback speed');
    for (const rate of [0.5,0.75,1,1.25,1.5,1.75,2]) speed.add(new Option(`${rate}×`,rate,rate === audio.playbackRate,rate === audio.playbackRate));
    speedLabel.append(speed); preferences.append(speedLabel);
    const status = document.createElement('p'); status.className = 'ws-audio-status'; status.setAttribute('role','status');
    const help = document.createElement('p'); help.className = 'ws-audio-help'; help.textContent = 'Click the waveform to seek · Ctrl / ⌘ + scroll: zoom · Shift + scroll: pan · Space: play/pause · ← / →: 5 seconds · M: mute';
    card.append(audio, header, waveToolbar, wave, timeline, controls, status, help); content.replaceChildren(card);
    const speedPicker = window.EduSelect?.enhance(speed, {signal:lifetime.signal, compact:true});
    const duration = () => Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    function saveState() {
        if (restoredPosition) viewState.time = Math.max(0,audio.currentTime || 0);
        Object.assign(viewState,{volume:audio.volume,muted:audio.muted,rate:audio.playbackRate,loop:audio.loop,zoom:waveZoom,viewStart:waveStart});
    }
    const time = seconds => {
        if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
        const n = Math.floor(seconds), s = String(n % 60).padStart(2,'0'), m = Math.floor(n / 60);
        return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2,'0')}:${s}` : `${m}:${s}`;
    };
    function updateTimeline() {
        if (disposed) return;
        const end = duration(), current = Math.max(0, audio.currentTime || 0);
        seek.max = end; seek.disabled = !end || mediaFailed;
        seek.value = Math.min(current, end); seek.setAttribute('aria-valuetext',`${time(current)} of ${time(end)}`);
        seek.style.setProperty('--audio-progress', `${end ? current / end * 100 : 0}%`);
        elapsed.textContent = time(current); durationLabel.textContent = end ? time(end) : '–:––';
        back.disabled = forward.disabled = !end || mediaFailed;
        if (!audio.paused && end && (current < waveStart || current > waveStart+end/waveZoom)) {
            waveStart = Math.max(0,Math.min(end-end/waveZoom,current-end/waveZoom*.2));
        }
        drawWaveform();
    }
    function updateVolume() {
        const muted = audio.muted || audio.volume === 0;
        mute.setAttribute('aria-label', muted ? 'Unmute' : 'Mute'); mute.title = muted ? 'Unmute' : 'Mute';
        mute.setAttribute('aria-pressed',String(muted));
        mute.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m11 5-6 4H2v6h3l6 4z"/>' + (muted ? '<path d="m16 9 5 6m0-6-5 6"/>' : '<path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>') + '</svg>';
        volume.value = muted ? 0 : audio.volume;
        volume.style.setProperty('--audio-progress', `${muted ? 0 : audio.volume * 100}%`);
        volume.setAttribute('aria-valuetext',`${Math.round((muted ? 0 : audio.volume) * 100)} percent`);
    }
    function updatePlayback() {
        const playing = !audio.paused && !audio.ended;
        play.innerHTML = playing ? pauseIcon : playIcon; play.setAttribute('aria-label',playing ? 'Pause' : 'Play'); play.title = playing ? 'Pause' : 'Play';
        card.classList.toggle('is-playing',playing);
        cancelAnimationFrame(animation);
        const tick = () => { if (disposed) return; updateTimeline(); if (!audio.paused && !audio.ended) animation = requestAnimationFrame(tick); };
        if (playing) animation = requestAnimationFrame(tick);
        updateTimeline();
    }
    async function togglePlayback() {
        if (disposed || mediaFailed) return;
        if (!audio.paused && !audio.ended) { audio.pause(); return; }
        try {
            status.textContent = '';
            if (audio.ended) audio.currentTime = 0;
            await audio.play();
        } catch (error) {
            if (disposed || error.name === 'AbortError') return;
            status.textContent = error.name === 'NotAllowedError'
                ? 'Playback was blocked by your browser. Press Play to try again.'
                : 'This audio could not be played. The format or codec may not be supported by your browser; download the original to open it locally.';
        }
    }
    function seekTo(value) {
        const end = duration(); if (!end || disposed || mediaFailed) return;
        audio.currentTime = Math.max(0, Math.min(end, Number(value) || 0));
        if (audio.currentTime < waveStart || audio.currentTime > waveStart+end/waveZoom) {
            waveStart = Math.max(0,Math.min(end-end/waveZoom,audio.currentTime-end/waveZoom/2));
        }
        updateTimeline(); saveState();
    }
    function zoomWave(value, anchorFraction = .5) {
        const end = duration(); if (!end) return;
        const anchorTime = waveStart+end/waveZoom*anchorFraction;
        waveZoom = Math.max(1,Math.min(8,value));
        waveStart = Math.max(0,Math.min(end-end/waveZoom,anchorTime-end/waveZoom*anchorFraction));
        drawWaveform(); saveState();
    }
    function drawWaveform() {
        const end = duration(), span = end/waveZoom;
        waveStart = Math.max(0,Math.min(Math.max(0,end-span),waveStart));
        wavePercent.value = `${Math.round(waveZoom*100)}%`;
        waveMinus.disabled = !end || waveZoom <= 1; wavePlus.disabled = !end || waveZoom >= 8;
        waveRange.textContent = end ? `${time(waveStart)} – ${time(waveStart+span)}` : 'Waveform';
        const width = Math.max(1, wave.clientWidth), height = Math.max(1, wave.clientHeight);
        const density = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(width*density) || canvas.height !== Math.round(height*density)) {
            canvas.width = Math.round(width*density); canvas.height = Math.round(height*density);
        }
        const ctx = canvas.getContext('2d'); if (!ctx) return;
        ctx.setTransform(density,0,0,density,0,0); ctx.clearRect(0,0,width,height);
        const styles = getComputedStyle(card), accent = styles.getPropertyValue('--accent').trim() || '#38bdf8';
        const base = styles.getPropertyValue('--audio-wave-color').trim() || '#515b6f';
        const cursor = span ? (audio.currentTime-waveStart)/span : 0;
        const progress = Math.max(0,Math.min(1,cursor));
        const drawBars = color => {
            ctx.fillStyle = color;
            if (!peaks) { ctx.fillRect(16,height/2,width-32,1); return; }
            const count = Math.max(1, Math.floor((width-32)/5));
            for (let i = 0; i < count; i++) {
                const from = Math.floor((waveStart/end+i/count/waveZoom)*peaks.length), to = Math.min(peaks.length,Math.max(from+1,Math.floor((waveStart/end+(i+1)/count/waveZoom)*peaks.length)));
                let peak = 0; for (let p = from; p < to; p++) peak = Math.max(peak, peaks[p] || 0);
                const barHeight = Math.max(2,peak*(height-36));
                ctx.fillRect(16+i*(width-32)/count,(height-barHeight)/2,Math.max(1,(width-32)/count-2),barHeight);
            }
        };
        drawBars(base); ctx.save(); ctx.beginPath(); ctx.rect(0,0,16+(width-32)*progress,height); ctx.clip(); drawBars(accent); ctx.restore();
        if (end && cursor >= 0 && cursor <= 1) { ctx.fillStyle = accent; ctx.fillRect(16+(width-32)*progress-1,12,2,height-24); }
    }
    function waveUnavailable(message) { if (!disposed) { waveNote.hidden = false; waveNote.textContent = message; } }
    async function buildWaveform() {
        if (waveformStarted || disposed || !duration()) return;
        waveformStarted = true;
        // Decode separately from playback. Cap both compressed input and duration, and
        // resample to 11 kHz to keep the decoded waveform buffer reasonably small.
        if (buffer.byteLength > 24*1024*1024 || duration() > 12*60) {
            waveUnavailable('Waveform unavailable for large audio files. Playback and seeking are still available.'); return;
        }
        const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!OfflineContext) { waveUnavailable('Waveform is not supported by this browser. Playback is still available.'); return; }
        try {
            const context = new OfflineContext(1,1,11025);
            const decoded = await context.decodeAudioData(buffer.slice(0));
            if (disposed) return;
            const bars = Math.min(1400,decoded.length), result = new Float32Array(bars);
            for (let c = 0; c < decoded.numberOfChannels; c++) {
                const channel = decoded.getChannelData(c);
                for (let bar = 0; bar < bars; bar++) {
                    if (bar > 0 && bar % 200 === 0) {
                        await new Promise(resolve => setTimeout(resolve,0));
                        if (disposed) return;
                    }
                    const start = Math.floor(bar*channel.length/bars), end = Math.floor((bar+1)*channel.length/bars);
                    let peak = result[bar];
                    for (let sample = start; sample < end; sample++) peak = Math.max(peak,Math.abs(channel[sample]));
                    result[bar] = peak;
                }
            }
            let highest = 0; for (const peak of result) highest = Math.max(highest,peak);
            // Normalize the display, preserving relative loudness and genuine silence.
            if (highest > 0) for (let i = 0; i < result.length; i++) result[i] /= highest;
            peaks = result; waveNote.hidden = true; wave.dataset.ready = 'true';
            details.textContent = `${fileName.split('.').pop().toUpperCase()} audio · ${time(duration())} · ${decoded.numberOfChannels === 1 ? 'Mono' : decoded.numberOfChannels === 2 ? 'Stereo' : decoded.numberOfChannels+' channels'}`;
            drawWaveform();
        } catch { waveUnavailable('Waveform unavailable for this codec. Playback is still available if your browser supports the file.'); }
    }
    listen(audio,'loadedmetadata',() => {
        if (!restoredPosition) { restoredPosition = true; if (restoredTime && duration()) audio.currentTime = Math.min(restoredTime,duration()); }
        details.textContent = `${fileName.split('.').pop().toUpperCase()} audio · ${time(duration())}`;
        updateTimeline(); void buildWaveform();
    });
    listen(audio,'durationchange',() => { updateTimeline(); void buildWaveform(); });
    for (const event of ['play','pause','ended']) listen(audio,event,updatePlayback);
    for (const event of ['timeupdate','seeked']) listen(audio,event,() => { updateTimeline(); saveState(); });
    listen(audio,'volumechange',() => { updateVolume(); saveState(); });
    listen(audio,'ratechange',() => { speed.value = String(audio.playbackRate); speedPicker?.sync(); saveState(); });
    listen(audio,'waiting',() => { if (!audio.paused) status.textContent = 'Buffering audio…'; });
    listen(audio,'playing',() => { status.textContent = ''; });
    listen(audio,'error',() => {
        mediaFailed = true; play.disabled = true; seek.disabled = back.disabled = forward.disabled = true;
        audio.pause();
        status.textContent = 'Your browser cannot play this audio format or the file is damaged. Download the original to open it in a compatible app.';
        waveUnavailable('Audio preview unavailable');
        onFailure?.();
    });
    listen(seek,'input',() => seekTo(seek.value));
    listen(seek,'keydown',event => {
        const steps = {ArrowLeft:-5,ArrowRight:5,ArrowDown:-5,ArrowUp:5,PageDown:-30,PageUp:30};
        if (event.key in steps || event.key === 'Home' || event.key === 'End') {
            event.preventDefault(); event.stopPropagation();
            seekTo(event.key === 'Home' ? 0 : event.key === 'End' ? duration() : audio.currentTime+steps[event.key]);
        }
    });
    listen(volume,'input',() => { const value = Number(volume.value); if (value > 0) previousVolume = value; audio.volume = value; audio.muted = false; });
    listen(speed,'change',() => { audio.defaultPlaybackRate = audio.playbackRate = Number(speed.value); });
    const seekFromPointer = event => {
        const rect = wave.getBoundingClientRect(), fraction = Math.max(0,Math.min(1,(event.clientX-rect.left-16)/Math.max(1,rect.width-32)));
        seekTo(waveStart+fraction*duration()/waveZoom);
    };
    listen(wave,'pointerdown',event => {
        if (event.button !== 0 || !duration() || mediaFailed) return;
        event.preventDefault(); scrubbing = true; wave.setPointerCapture(event.pointerId); seek.focus(); seekFromPointer(event);
    });
    listen(wave,'pointermove',event => { if (scrubbing) seekFromPointer(event); });
    for (const event of ['pointerup','pointercancel','lostpointercapture']) listen(wave,event,() => { scrubbing = false; });
    listen(wave,'wheel',event => {
        if (!duration()) return;
        if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            const rect = wave.getBoundingClientRect(), anchor = Math.max(0,Math.min(1,(event.clientX-rect.left-16)/Math.max(1,rect.width-32)));
            zoomWave(waveZoom*Math.exp(-Math.max(-200,Math.min(200,event.deltaY))*.004),anchor);
        } else if (waveZoom > 1 && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
            event.preventDefault();
            waveStart += (event.deltaX || event.deltaY)/Math.max(1,wave.clientWidth)*duration()/waveZoom;
            drawWaveform(); saveState();
        }
    },{passive:false});
    listen(card,'keydown',event => {
        if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(event.target.tagName) || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === ' ' || event.key.toLowerCase() === 'k') { event.preventDefault(); void togglePlayback(); }
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); seekTo(audio.currentTime+(event.key === 'ArrowLeft' ? -5 : 5)); }
        else if (event.key.toLowerCase() === 'm') { event.preventDefault(); mute.click(); }
    });
    resizeObserver = new ResizeObserver(drawWaveform); resizeObserver.observe(wave);
    function dispose() {
        if (disposed) return;
        saveState(); disposed = true; lifetime.abort(); signal?.removeEventListener('abort',dispose);
        cancelAnimationFrame(animation); resizeObserver.disconnect();
        audio.pause(); audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(url); peaks = null;
    }
    signal?.addEventListener('abort',dispose,{once:true});
    updateVolume(); updateTimeline(); audio.src = url;
    return {audio, dispose};
}

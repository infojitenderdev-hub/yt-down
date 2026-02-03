/**
 * YouTube Downloader API Server v2.0
 * Simplified & More Reliable for Railway/Render
 */

const express = require('express');
const cors = require('cors');

// Load ytdl-core
let ytdl;
try {
    ytdl = require('@distube/ytdl-core');
    console.log('✓ ytdl-core loaded');
} catch (e) {
    console.error('✗ ytdl-core failed:', e.message);
    process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

// CORS - Allow all
app.use(cors());
app.use(express.json());

// Logging
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}${req.query.videoId ? ' - ' + req.query.videoId : ''}`);
    next();
});

// Helpers
function isValidVideoId(id) {
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id);
}

function extractVideoId(url) {
    if (!url) return null;
    const patterns = [
        /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
        /^([a-zA-Z0-9_-]{11})$/
    ];
    for (const p of patterns) {
        const m = url.match(p);
        if (m) return m[1];
    }
    return null;
}

function formatDuration(sec) {
    if (!sec) return '0:00';
    sec = parseInt(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h > 0 
        ? `${h}:${m.toString().padStart(2,'0')}:${s.toString().padStart(2,'0')}` 
        : `${m}:${s.toString().padStart(2,'0')}`;
}

function formatViews(n) {
    if (!n) return '0';
    n = parseInt(n);
    if (n >= 1e9) return (n/1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n/1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n/1e3).toFixed(1) + 'K';
    return n.toString();
}

function formatSize(bytes) {
    if (!bytes) return 'Unknown';
    bytes = parseInt(bytes);
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + sizes[i];
}

function sanitizeFilename(name) {
    return (name || 'video').replace(/[<>:"/\\|?*]/g, '').substring(0, 100);
}

// ==================== ROUTES ====================

// Health check
app.get('/', (req, res) => {
    res.json({
        status: 'ok',
        service: 'YT Downloader API',
        version: '2.0.0',
        endpoints: {
            info: '/api/info?videoId=VIDEO_ID',
            download: '/api/download?videoId=VIDEO_ID&type=video&quality=720',
            health: '/api/health'
        }
    });
});

app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Get video info
app.get('/api/info', async (req, res) => {
    try {
        let videoId = req.query.videoId || extractVideoId(req.query.url);
        
        if (!isValidVideoId(videoId)) {
            return res.status(400).json({ success: false, error: 'Invalid video ID' });
        }
        
        console.log(`[INFO] Fetching: ${videoId}`);
        
        const info = await ytdl.getInfo(`https://www.youtube.com/watch?v=${videoId}`);
        const details = info.videoDetails;
        
        // Get formats
        const videoFormats = [];
        const audioFormats = [];
        const seenQualities = new Set();
        
        // Combined formats (has both video + audio)
        info.formats
            .filter(f => f.hasVideo && f.hasAudio && f.container === 'mp4')
            .sort((a, b) => (b.height || 0) - (a.height || 0))
            .forEach(f => {
                const q = `${f.height}p`;
                if (!seenQualities.has(q)) {
                    seenQualities.add(q);
                    videoFormats.push({
                        itag: f.itag,
                        quality: q,
                        height: f.height,
                        format: 'mp4',
                        size: formatSize(f.contentLength),
                        hasAudio: true
                    });
                }
            });
        
        // Audio formats
        const seenAudio = new Set();
        info.formats
            .filter(f => f.hasAudio && !f.hasVideo)
            .sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0))
            .forEach(f => {
                const br = f.audioBitrate || 128;
                const q = `${br}kbps`;
                if (!seenAudio.has(q)) {
                    seenAudio.add(q);
                    audioFormats.push({
                        itag: f.itag,
                        quality: q,
                        bitrate: br,
                        format: 'mp3',
                        size: formatSize(f.contentLength)
                    });
                }
            });
        
        res.json({
            success: true,
            videoId,
            title: details.title,
            channelName: details.author?.name || details.ownerChannelName || 'Unknown',
            thumbnail: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
            duration: parseInt(details.lengthSeconds) || 0,
            durationFormatted: formatDuration(details.lengthSeconds),
            viewCount: details.viewCount || '0',
            viewCountFormatted: formatViews(details.viewCount),
            description: (details.description || '').substring(0, 300),
            formats: {
                video: videoFormats,
                audio: audioFormats
            }
        });
        
    } catch (err) {
        console.error('[INFO ERROR]', err.message);
        res.status(500).json({ 
            success: false, 
            error: 'Failed to get video info',
            message: err.message 
        });
    }
});

// Download video/audio
app.get('/api/download', async (req, res) => {
    try {
        let videoId = req.query.videoId || extractVideoId(req.query.url);
        const type = req.query.type || 'video';
        const quality = parseInt(req.query.quality) || 720;
        
        if (!isValidVideoId(videoId)) {
            return res.status(400).json({ success: false, error: 'Invalid video ID' });
        }
        
        console.log(`[DOWNLOAD] ${videoId} | ${type} | ${quality}`);
        
        const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const info = await ytdl.getInfo(videoUrl);
        const title = sanitizeFilename(info.videoDetails.title);
        
        if (type === 'audio') {
            // Audio download
            const filename = `${title}.mp3`;
            
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
            
            ytdl(videoUrl, {
                filter: 'audioonly',
                quality: 'highestaudio'
            }).pipe(res);
            
        } else {
            // Video download - find best combined format
            const filename = `${title}.mp4`;
            
            res.setHeader('Content-Type', 'video/mp4');
            res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
            
            // Find format with both video and audio
            let format = info.formats
                .filter(f => f.hasVideo && f.hasAudio && f.container === 'mp4')
                .sort((a, b) => Math.abs((a.height || 360) - quality) - Math.abs((b.height || 360) - quality))[0];
            
            if (format) {
                console.log(`[DOWNLOAD] Using: ${format.height}p combined`);
                ytdl(videoUrl, { format }).pipe(res);
            } else {
                // Fallback to highest quality
                console.log('[DOWNLOAD] Using: highest available');
                ytdl(videoUrl, { 
                    filter: f => f.hasVideo && f.hasAudio,
                    quality: 'highest'
                }).pipe(res);
            }
        }
        
    } catch (err) {
        console.error('[DOWNLOAD ERROR]', err.message);
        if (!res.headersSent) {
            res.status(500).json({ 
                success: false, 
                error: 'Download failed',
                message: err.message 
            });
        }
    }
});

// Handle stream errors
app.use((err, req, res, next) => {
    console.error('[ERROR]', err.message);
    if (!res.headersSent) {
        res.status(500).json({ error: err.message });
    }
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
    console.log(`
╔═══════════════════════════════════════════════╗
║     YT Downloader API v2.0 - Running!         ║
╠═══════════════════════════════════════════════╣
║  Port: ${PORT}                                    ║
║                                               ║
║  Endpoints:                                   ║
║  GET /api/info?videoId=xxx                    ║
║  GET /api/download?videoId=xxx&type=video     ║
╚═══════════════════════════════════════════════╝
`);
});

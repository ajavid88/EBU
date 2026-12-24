const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;

function decodeEscapes(s) {
  return s
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\//g, '/')
    .replace(/\\\\/g, '\\');
}

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&rsquo;/gi, '\u2019')
    .replace(/&lsquo;/gi, '\u2018')
    .replace(/&ldquo;/gi, '\u201C')
    .replace(/&rdquo;/gi, '\u201D')
    .replace(/&mdash;/gi, '\u2014')
    .replace(/&ndash;/gi, '\u2013')
    .replace(/&hellip;/gi, '\u2026')
    .replace(/&aacute;/gi, 'á')
    .replace(/&eacute;/gi, 'é')
    .replace(/&iacute;/gi, 'í')
    .replace(/&oacute;/gi, 'ó')
    .replace(/&uacute;/gi, 'ú')
    .replace(/&agrave;/gi, 'à')
    .replace(/&egrave;/gi, 'è')
    .replace(/&ccedil;/gi, 'ç')
    .replace(/&ntilde;/gi, 'ñ');
}

function htmlToText(html) {
  let s = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<td[^>]*>/gi, '\t');
  s = s.replace(/<[^>]+>/g, '');
  return decodeEntities(s);
}

function parseSynopsis(rawInput) {
  let s = String(rawInput || '');
  if (/\\u[0-9a-fA-F]{4}/.test(s)) s = decodeEscapes(s);
  if (/<[a-zA-Z][^>]*>/.test(s)) s = htmlToText(s);
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const lines = s.split('\n').map(l => l.trim()).filter(l => l.length);
  const text = lines.join('\n');

  const r = {};

  r.reference = (text.match(/Transmission synopsis reference number:\s*([^\n]+)/i) || [])[1] || null;
  if (r.reference) {
    const v = r.reference.match(/(\d{2}-\d{6})\s+version\s+(\d+)(?:\s+amendment\s+(\d+))?/i);
    if (v) {
      r.referenceNumber = v[1];
      r.version = v[2];
      r.amendment = v[3] || null;
    }
  }

  r.eventNumber = (text.match(/Event number:\s*([^\n]+)/i) || [])[1] || null;
  r.event = (text.match(/Event:\s*([^\n]+)/i) || [])[1] || null;

  const eventIdx = lines.findIndex(l => /^Event:/i.test(l));
  let bodyLines = [];
  if (eventIdx >= 0) {
    const stops = /^(Transmission type|Date and timing|Origin|Destinations|Routing):/i;
    for (let i = eventIdx + 1; i < lines.length; i++) {
      if (stops.test(lines[i])) break;
      if (lines[i].length) bodyLines.push(lines[i]);
    }
  }

  const feedTypeRe = /^(World Feed|Contribution|Unilateral|Multilateral)$/i;
  r.feedTypes = bodyLines.filter(l => feedTypeRe.test(l));
  const nonFeed = bodyLines.filter(l => !feedTypeRe.test(l));
  const matchLine = nonFeed.find(l => /\bvs\b/i.test(l) && /KO\s+\d/i.test(l));
  r.matchLine = matchLine || null;

  if (matchLine) {
    const m = matchLine.match(/^(.*?)\s+vs\s+(.*?)\s+KO\s+(\d{1,2}:\d{2})\s*([A-Za-z]+)\s*$/i);
    if (m) {
      r.teamA = m[1].trim();
      r.teamB = m[2].trim();
      r.kickoff = (m[3] + ' ' + m[4]).trim();
    }
    const remaining = nonFeed.filter(l => l !== matchLine);
    if (remaining.length) r.venue = remaining[remaining.length - 1];
  } else {
    if (nonFeed.length === 1) {
      r.venue = nonFeed[0];
    } else if (nonFeed.length === 2) {
      r.title = nonFeed[0];
      r.venue = nonFeed[1];
    } else if (nonFeed.length >= 3) {
      r.title = nonFeed[0];
      r.description = nonFeed.slice(1, -1).join('\n\n');
      r.venue = nonFeed[nonFeed.length - 1];
    }
  }

  r.transmissionType = (text.match(/Transmission type:\s*([^\n]+)/i) || [])[1] || null;
  r.dateWindow = (text.match(/(\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\s*[A-Z]+)/) || [])[1] || null;
  r.approxOut = (text.match(/Approx\.?\s*out:\s*([^\n]+)/i) || [])[1] || null;

  const originIdx = lines.findIndex(l => /^Origin$/i.test(l));
  r.origin = originIdx >= 0 ? (lines[originIdx + 1] || null) : null;
  r.technicalOrigin = (text.match(/Technical origin:\s*([^\n]+)/i) || [])[1] || null;

  r.destinations = parseDestinations(text);
  r.routing = (text.match(/Routing:\s*([^\n]+)/i) || [])[1] || null;
  r.routingDetails = parseRoutingDetails(text);
  r.distribution = parseDistribution(text);

  return r;
}

function parseDestinations(text) {
  const idx = text.search(/Destinations/i);
  if (idx < 0) return [];
  const start = text.indexOf('\n', idx);
  if (start < 0) return [];
  const routingIdx = text.search(/Routing:/i);
  const section = text.slice(start, routingIdx > 0 ? routingIdx : text.length);
  const lines = section.split('\n');
  const dests = [];
  for (const line of lines) {
    if (!line.includes('\t')) continue;
    const parts = line.split('\t').map(p => p.trim()).filter(p => p);
    if (parts.length >= 2) {
      dests.push({
        code: parts[0],
        city: parts[1],
        distribution: parts[2] || null
      });
    }
  }
  return dests;
}

function parseRoutingDetails(text) {
  const routingIdx = text.search(/Routing:/i);
  const distIdx = text.search(/Distribution network/i);
  if (routingIdx < 0) return { base: null, primary: [], backup: [], output: [], notes: [] };

  const end = distIdx > 0 ? distIdx : text.length;
  const section = text.slice(routingIdx, end);
  const lines = section.split('\n').map(l => l.trim()).filter(l => l);

  const hasMarkers = lines.some(l =>
    /^--$/.test(l) ||
    /^---$/.test(l) ||
    /^\*\*MAIN\*\*$/i.test(l) ||
    /^\*BU\*$/i.test(l) ||
    /^Backup$/i.test(l)
  );

  // Simple mode: just a list of routing lines with no markers
  if (!hasMarkers) {
    const primary = lines.filter(l => !/^Routing:/i.test(l));
    return { base: null, primary: primary, backup: [], output: [], notes: [] };
  }

  // Structured mode: phases separated by markers
  let base = null;
  let phase = 'header';
  const primary = [], backup = [], output = [], notes = [];

  for (const line of lines) {
    if (/^Routing:/i.test(line)) { phase = 'header'; continue; }
    if (/^--$/.test(line)) { phase = 'notes'; continue; }
    if (/^\*\*MAIN\*\*$/i.test(line)) { phase = 'primary'; continue; }
    if (/^\*BU\*$/i.test(line)) { phase = 'backup'; continue; }
    if (/^---$/.test(line)) {
      if (phase === 'notes') phase = 'primary';
      else if (phase === 'primary') phase = 'backup';
      else if (phase === 'backup') phase = 'output';
      continue;
    }
    if (/^Backup$/i.test(line)) { phase = 'backup'; continue; }
    if (/^(Source:|HB to set|Output on)/i.test(line)) { notes.push(line); continue; }

    if (phase === 'notes') {
      if (/ZZEBU\//i.test(line)) {
        phase = 'primary';
        primary.push(line);
      } else {
        notes.push(line);
      }
      continue;
    }

    if (phase === 'header' && !base) { base = line; continue; }
    if (phase === 'primary') primary.push(line);
    else if (phase === 'backup') backup.push(line);
    else if (phase === 'output') output.push(line);
  }

  return { base, primary, backup, output, notes };
}

function parseDistribution(text) {
  const idx = text.search(/Distribution network/i);
  if (idx < 0) return [];
  const section = text.slice(idx);
  const lines = section.split('\n');
  const blocks = [];
  let current = null;

  const HEADER_TYPES = {
    'resource': 'resource',
    'satellite': 'satellite',
    'fiber circuit': 'fiber',
    'ip': 'ip',
    'circuit': 'circuit',
    'stream': 'stream'
  };

  for (const line of lines) {
    if (!line.includes('\t')) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const key = parts[0].trim();
    const value = parts.slice(1).join('\t').trim();

    const headerType = HEADER_TYPES[key.toLowerCase()];

    if (headerType) {
      if (current) blocks.push(current);
      current = {
        type: headerType,
        title: value,
        fields: {}
      };
    } else if (current) {
      current.fields[key] = value;
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    try {
      const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('index.html not found next to server.js');
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/api/parse') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { input } = JSON.parse(body);
        const result = parseSynopsis(input);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log('Server running at http://localhost:' + PORT);
});
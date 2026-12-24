// Changelog scraper for Google Antigravity release notes.
// Source: https://antigravity.google/docs/changelog.md (official markdown feed).
// Replaces the old minified-JS-bundle regex scraper.
//
// Usage: node extract_changelog.js <version> [surface]
//   version: e.g. 2.43.1 (leading "v" optional)
//   surface: app | ide | cli | sdk (default: app)
//
// Version numbers overlap across surfaces (e.g. App v2.10.0 and IDE v2.10.0
// are different releases), so the surface scope is mandatory for correctness.

const { execSync } = require('child_process');

const CHANGELOG_URL = 'https://antigravity.google/docs/changelog.md';

const SURFACES = {
    app: /^Antigravity App\s*$/,
    ide: /^Antigravity IDE\s*$/,
    cli: /^Antigravity CLI\s*$/,
    sdk: /^Antigravity SDK\s*$/,
};

function fetchChangelog() {
    return execSync(`curl -fsSL -A "Mozilla/5.0" ${CHANGELOG_URL}`, {
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
    });
}

// Split the document into { title, lines } sections at "## " headings.
function splitSurfaces(md) {
    const surfaces = [];
    let current = null;
    for (const line of md.split('\n')) {
        const h2 = line.match(/^## (.+)$/);
        if (h2) {
            current = { title: h2[1], lines: [] };
            surfaces.push(current);
        } else if (current) {
            current.lines.push(line);
        }
    }
    return surfaces;
}

// Extract the entry block for one version inside one surface section.
// An entry starts at "### [vX.Y.Z]" and runs to the next "### [" heading.
function findEntry(surface, targetVersion) {
    const escaped = targetVersion.replace(/\./g, '\\.');
    const startRe = new RegExp(`^### \\[v?${escaped}(\\]|-)`);
    const lines = surface.lines;
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
        if (startRe.test(lines[i])) { start = i; break; }
    }
    if (start === -1) return null;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
        if (/^### \[/.test(lines[i])) { end = i; break; }
    }
    return lines.slice(start, end);
}

const clean = (s) =>
    s.replace(/<br>/gi, '\n').replace(/<\/?[^>]+(>|$)/g, '').replace(/\s+$/, '');

function formatEntry(entryLines) {
    const body = entryLines.slice(1); // drop the version heading line

    // Title: first "### " heading that is not a version link.
    let title = '';
    let titleIdx = -1;
    for (let i = 0; i < body.length; i++) {
        const m = body[i].match(/^### (.+)$/);
        if (m && !/^\[/.test(m[1].trim())) { title = clean(m[1]); titleIdx = i; break; }
    }
    if (titleIdx === -1) return null;

    // Date: "Month D, YYYY" line appearing before the title.
    let date = '';
    for (let i = 0; i < titleIdx; i++) {
        const t = body[i].trim();
        if (/^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(t)) { date = t; break; }
    }

    // Description: paragraphs between the title and the first "**Label:**" group.
    const descLines = [];
    for (let i = titleIdx + 1; i < body.length; i++) {
        if (/^\*\*.+:\*\*\s*$/.test(body[i].trim())) break;
        if (descLines.length === 0 && !body[i].trim()) continue;
        if (/^---\s*$/.test(body[i])) break;
        descLines.push(body[i]);
    }
    const description = clean(descLines.join('\n'));

    // Bullet groups: "**Improvements:**" / "**Fixes:**" / etc. followed by "* " items.
    const groups = [];
    let currentGroup = null;
    for (let i = titleIdx + 1; i < body.length; i++) {
        const label = body[i].trim().match(/^\*\*(.+):\*\*\s*$/);
        if (label) {
            currentGroup = { label: label[1], bullets: [] };
            groups.push(currentGroup);
            continue;
        }
        const bullet = body[i].match(/^\*\s+(.+)$/);
        if (bullet && currentGroup) {
            currentGroup.bullets.push(clean(bullet[1]));
        }
    }

    let markdown = `### ${title}\n\n`;
    if (date) markdown += `_${date}_\n\n`;
    if (description) markdown += `${description}\n\n`;
    for (const g of groups) {
        if (g.bullets.length === 0) continue;
        markdown += `**${g.label}:**\n`;
        for (const b of g.bullets) markdown += `- ${b}\n`;
        markdown += '\n';
    }

    return markdown.trim();
}

function getChangelog(targetVersion, surfaceKey) {
    try {
        const md = fetchChangelog();
        const surfaceRe = SURFACES[surfaceKey];
        const surface = splitSurfaces(md).find((s) => surfaceRe && surfaceRe.test(s.title));
        if (!surface) return `No official notes found for version ${targetVersion}`;

        const entry = findEntry(surface, targetVersion);
        if (!entry) return `No official notes found for version ${targetVersion}`;

        const formatted = formatEntry(entry);
        return formatted || `No official notes found for version ${targetVersion}`;
    } catch (err) {
        console.error('Scraper error:', err.message);
        process.exit(1);
    }
}

const version = (process.argv[2] || '').replace(/^v/, '');
const surface = (process.argv[3] || 'app').toLowerCase();
if (!/^\d+\.\d+\.\d+/.test(version)) {
    console.error('Usage: node extract_changelog.js <version> [app|ide|cli|sdk]');
    process.exit(1);
}
console.log(getChangelog(version, surface));

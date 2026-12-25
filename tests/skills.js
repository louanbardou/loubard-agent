// Bibliothèque de skills : création, lecture, liens symboliques refusés. Usage : node tests/skills.js
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-')); process.env.UNLIMITED_ROOT = T; process.env.POD_ROOT = T;
const store = require('../app/store'), skills = require('../app/skills');
skills.seed(); assert(skills.list().length >= 3, 'skills livrés');
skills.save('mon-skill', 'Quand : "test"', '# Fais ceci'); assert.strictEqual(skills.read('mon-skill').body.trim(), '# Fais ceci');
assert(skills.index().includes('mon-skill'));
assert.throws(() => skills.save('../x', 'd', 'b'));
const dir = path.join(store.SHARED, 'skills'); fs.writeFileSync(T + '/secret', 'SECRET');
fs.mkdirSync(dir + '/piege'); fs.symlinkSync(T + '/secret', dir + '/piege/SKILL.md'); assert.throws(() => skills.read('piege')); assert(!skills.list().some(s => s.name === 'piege'));
fs.symlinkSync(T, dir + '/lien'); assert.throws(() => skills.read('lien')); assert.throws(() => skills.remove('lien'));
skills.remove('mon-skill'); assert(!skills.list().some(s => s.name === 'mon-skill'));
console.log('skills : ok', store.SHARED.startsWith(T) ? '' : '(ATTENTION hors dossier temporaire)');

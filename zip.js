// Écriture d'un fichier .zip sans compression (les JPEG ne se compressent pas de toute façon).
// fichiers : [{ nom: 'photos/abc.jpg', donnees: Blob | Uint8Array | string }] → Blob

const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(octets) {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE_CRC[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dateDos(d) {
  return {
    heure: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    jour: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export async function creerZip(fichiers) {
  const enc = new TextEncoder();
  const { heure, jour } = dateDos(new Date());
  const morceaux = [], central = [];
  let position = 0;

  for (const f of fichiers) {
    const octets = typeof f.donnees === 'string' ? enc.encode(f.donnees)
      : f.donnees instanceof Uint8Array ? f.donnees
      : new Uint8Array(await f.donnees.arrayBuffer());
    const nom = enc.encode(f.nom);
    const crc = crc32(octets);

    const entete = new DataView(new ArrayBuffer(30));
    entete.setUint32(0, 0x04034b50, true);
    entete.setUint16(4, 20, true);
    entete.setUint16(6, 0x0800, true); // noms en UTF-8
    entete.setUint16(8, 0, true);      // sans compression
    entete.setUint16(10, heure, true);
    entete.setUint16(12, jour, true);
    entete.setUint32(14, crc, true);
    entete.setUint32(18, octets.length, true);
    entete.setUint32(22, octets.length, true);
    entete.setUint16(26, nom.length, true);
    entete.setUint16(28, 0, true);
    morceaux.push(entete, nom, octets);

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, heure, true);
    c.setUint16(14, jour, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, octets.length, true);
    c.setUint32(24, octets.length, true);
    c.setUint16(28, nom.length, true);
    c.setUint32(42, position, true);
    central.push(c, nom);

    position += 30 + nom.length + octets.length;
  }

  const tailleCentrale = central.reduce((s, p) => s + p.byteLength, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, fichiers.length, true);
  fin.setUint16(10, fichiers.length, true);
  fin.setUint32(12, tailleCentrale, true);
  fin.setUint32(16, position, true);

  return new Blob([...morceaux, ...central, fin], { type: 'application/zip' });
}

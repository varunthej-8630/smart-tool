import type { SignatureFieldReport, SignatureStatus, SignatureValidationReport } from './types.js';

interface AsnNode {
  tag: number;
  start: number; // offset of tag byte
  headerLen: number;
  contentStart: number;
  contentLen: number;
  end: number;
  children?: AsnNode[];
}

function readDerNode(buf: Uint8Array, offset: number, limit = buf.length): AsnNode | null {
  if (offset + 2 > limit) return null;
  const tag = buf[offset]!;
  let lenByte = buf[offset + 1]!;
  let headerLen = 2;
  let contentLen = 0;

  if ((lenByte & 0x80) === 0) {
    contentLen = lenByte;
  } else {
    const numBytes = lenByte & 0x7f;
    if (numBytes === 0 || numBytes > 4 || offset + 2 + numBytes > limit) return null;
    headerLen = 2 + numBytes;
    for (let i = 0; i < numBytes; i++) {
      contentLen = (contentLen << 8) | buf[offset + 2 + i]!;
    }
  }
  const contentStart = offset + headerLen;
  const end = contentStart + contentLen;
  if (contentLen < 0 || end > limit) return null;

  const node: AsnNode = { tag, start: offset, headerLen, contentStart, contentLen, end };
  // Parse children for constructed tags (bit 6 set: 0x20)
  if ((tag & 0x20) !== 0) {
    const children: AsnNode[] = [];
    let cur = contentStart;
    while (cur < end) {
      const child = readDerNode(buf, cur, end);
      if (!child) break;
      children.push(child);
      cur = child.end;
    }
    node.children = children;
  }
  return node;
}

function oidToString(buf: Uint8Array, node: AsnNode): string {
  const bytes = buf.subarray(node.contentStart, node.end);
  if (bytes.length === 0) return '';
  const first = bytes[0]!;
  const out: number[] = [Math.floor(first / 40), first % 40];
  let val = 0;
  for (let i = 1; i < bytes.length; i++) {
    val = (val << 7) | (bytes[i]! & 0x7f);
    if ((bytes[i]! & 0x80) === 0) {
      out.push(val);
      val = 0;
    }
  }
  return out.join('.');
}

function decodeText(buf: Uint8Array, node: AsnNode): string {
  const slice = buf.subarray(node.contentStart, node.end);
  if (node.tag === 0x1e) {
    // BMPString (UTF-16BE)
    let s = '';
    for (let i = 0; i + 1 < slice.length; i += 2) {
      s += String.fromCharCode((slice[i]! << 8) | slice[i + 1]!);
    }
    return s;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(slice);
}

function parseAsn1Time(buf: Uint8Array, node: AsnNode): Date | null {
  const raw = decodeText(buf, node).trim();
  const utcMatch = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(raw);
  if (utcMatch) {
    const yy = Number(utcMatch[1]);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return new Date(Date.UTC(year, Number(utcMatch[2]) - 1, Number(utcMatch[3]), Number(utcMatch[4]), Number(utcMatch[5]), Number(utcMatch[6])));
  }
  const genMatch = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(raw);
  if (genMatch) {
    return new Date(Date.UTC(Number(genMatch[1]), Number(genMatch[2]) - 1, Number(genMatch[3]), Number(genMatch[4]), Number(genMatch[5]), Number(genMatch[6])));
  }
  return null;
}

function bytesToHex(buf: Uint8Array): string {
  let out = '';
  for (let i = 0; i < buf.length; i++) out += buf[i]!.toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function extractCommonName(buf: Uint8Array, nameNode: AsnNode | undefined): string | null {
  if (!nameNode?.children) return null;
  let fallback: string | null = null;
  for (const rdn of nameNode.children) {
    if (!rdn.children) continue;
    for (const atv of rdn.children) {
      if (!atv.children || atv.children.length < 2) continue;
      const oid = oidToString(buf, atv.children[0]!);
      const val = decodeText(buf, atv.children[1]!).trim();
      if (oid === '2.5.4.3' && val) return val; // CN
      if (oid === '2.5.4.10' && !fallback && val) fallback = val; // O
    }
  }
  return fallback;
}

interface ParsedCertSummary {
  rawBytes: Uint8Array;
  subjectCn: string | null;
  issuerCn: string | null;
  serialHex: string | null;
  notBefore: Date | null;
  notAfter: Date | null;
  spkiBytes: Uint8Array | null;
}

function parseCertificate(buf: Uint8Array, certNode: AsnNode): ParsedCertSummary | null {
  const tbs = certNode.children?.[0];
  if (!tbs?.children || tbs.children.length < 6) return null;
  let idx = 0;
  // Optional [0] version tag
  if (tbs.children[0]!.tag === 0xa0) idx = 1;
  const serialNode = tbs.children[idx];
  const issuerNode = tbs.children[idx + 2];
  const validityNode = tbs.children[idx + 3];
  const subjectNode = tbs.children[idx + 4];
  const spkiNode = tbs.children[idx + 5];

  const notBefore = validityNode?.children?.[0] ? parseAsn1Time(buf, validityNode.children[0]) : null;
  const notAfter = validityNode?.children?.[1] ? parseAsn1Time(buf, validityNode.children[1]) : null;

  return {
    rawBytes: buf.subarray(certNode.start, certNode.end),
    subjectCn: extractCommonName(buf, subjectNode),
    issuerCn: extractCommonName(buf, issuerNode),
    serialHex: serialNode ? bytesToHex(buf.subarray(serialNode.contentStart, serialNode.end)).toUpperCase() : null,
    notBefore,
    notAfter,
    spkiBytes: spkiNode ? buf.subarray(spkiNode.start, spkiNode.end) : null,
  };
}

const DIGEST_OID_MAP: Record<string, { name: string; webCrypto: 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512' }> = {
  '1.3.14.3.2.26': { name: 'SHA-1', webCrypto: 'SHA-1' },
  '2.16.840.1.101.3.4.2.1': { name: 'SHA-256', webCrypto: 'SHA-256' },
  '2.16.840.1.101.3.4.2.2': { name: 'SHA-384', webCrypto: 'SHA-384' },
  '2.16.840.1.101.3.4.2.3': { name: 'SHA-512', webCrypto: 'SHA-512' },
};

const SIG_OID_NAMES: Record<string, string> = {
  '1.2.840.113549.1.1.1': 'RSA',
  '1.2.840.113549.1.1.11': 'RSA-SHA256',
  '1.2.840.113549.1.1.12': 'RSA-SHA384',
  '1.2.840.113549.1.1.13': 'RSA-SHA512',
  '1.2.840.113549.1.1.5': 'RSA-SHA1',
  '1.2.840.10045.2.1': 'ECDSA',
  '1.2.840.10045.4.3.2': 'ECDSA-SHA256',
  '1.2.840.10045.4.3.3': 'ECDSA-SHA384',
};

function parsePdfDate(raw: string | null): string | null {
  if (!raw) return null;
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(raw);
  if (!m) return raw;
  const y = m[1];
  const mo = m[2] ?? '01';
  const d = m[3] ?? '01';
  const h = m[4] ?? '00';
  const mi = m[5] ?? '00';
  const s = m[6] ?? '00';
  return `${y}-${mo}-${d}T${h}:${mi}:${s}Z`;
}

function extractPdfStringProp(dictText: string, key: string): string | null {
  const re = new RegExp(`/${key}\\s*\\(([^)]*)\\)`);
  const m = re.exec(dictText);
  return m ? m[1]!.replace(/\\([()\\])/g, '$1').trim() || null : null;
}

function concatByteRange(pdfBytes: Uint8Array, br: [number, number, number, number]): Uint8Array | null {
  const [a, b, c, d] = br;
  if (a < 0 || b < 0 || c < 0 || d < 0 || a + b > pdfBytes.length || c + d > pdfBytes.length || a + b > c) {
    return null;
  }
  const out = new Uint8Array(b + d);
  out.set(pdfBytes.subarray(a, a + b), 0);
  out.set(pdfBytes.subarray(c, c + d), b);
  return out;
}

function buffersEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function statusToLabel(status: SignatureStatus): string {
  switch (status) {
    case 'valid_trusted': return 'Cryptographically valid and trusted';
    case 'valid_untrusted': return 'Cryptographically valid, trust not established';
    case 'invalid': return 'Invalid signature';
    case 'modified': return 'Document modified after signing';
    case 'unable_to_verify': return 'Unable to verify';
  }
}

/**
 * Inspects a PDF strictly read-only (never alters input bytes) for cryptographic digital
 * signature fields (`/Type /Sig`, `/ByteRange`, `/Contents`) and verifies PKCS#7 / CMS
 * digest & signature integrity locally using Web Crypto (`crypto.subtle`).
 *
 * Offline browser verification cannot check live CRL/OCSP revocation or government trust
 * lists unless trusted root certificates are explicitly supplied by the host.
 */
export async function validatePdfSignatures(
  pdfBytes: Uint8Array,
  fileName = 'document.pdf',
): Promise<SignatureValidationReport> {
  const t0 = performance.now();
  const latin1 = new TextDecoder('latin1').decode(pdfBytes);

  const limitations = [
    'A visible signature image is NOT a cryptographic digital signature.',
    'Cryptographic validity does not by itself establish legal validity.',
    'Offline browser verification cannot contact live CRL/OCSP revocation servers or external trust lists (e.g., CCA India).',
    'No PDF bytes are uploaded to external servers or modified.',
  ];

  // Detect /Type /Sig or /SubFilter /adbe.pkcs7.* signature dictionaries
  const byteRangeRegex = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  const matches: Array<{ index: number; br: [number, number, number, number] }> = [];
  let match: RegExpExecArray | null;
  while ((match = byteRangeRegex.exec(latin1)) !== null) {
    matches.push({
      index: match.index,
      br: [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])],
    });
  }

  // Heuristic hint for PDFs that might contain a visual signature image without cryptographic sig
  const visibleSignatureHint = matches.length === 0 && (/\/SigFlags\b/.test(latin1) || /\/FT\s*\/Sig\b/.test(latin1));

  if (matches.length === 0) {
    return {
      fileName,
      fileSizeBytes: pdfBytes.byteLength,
      signatureCount: 0,
      visibleSignatureHint,
      overallStatus: 'no_signatures',
      signatures: [],
      limitations,
      durationMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const signatures: SignatureFieldReport[] = [];

  for (let idx = 0; idx < matches.length; idx++) {
    const entry = matches[idx]!;
    const windowStart = Math.max(0, entry.index - 800);
    const windowEnd = Math.min(latin1.length, entry.index + 2400);
    const dictSlice = latin1.slice(windowStart, windowEnd);

    const fieldName = extractPdfStringProp(dictSlice, 'Name') ?? `Signature #${idx + 1}`;
    const reason = extractPdfStringProp(dictSlice, 'Reason');
    const location = extractPdfStringProp(dictSlice, 'Location');
    const pdfSigningTime = parsePdfDate(extractPdfStringProp(dictSlice, 'M'));

    const br = entry.br;
    const coversWholeDocument = br[0] === 0 && br[2] + br[3] === pdfBytes.length;

    const details: string[] = [];
    if (!coversWholeDocument) {
      details.push(`ByteRange ends at ${br[2] + br[3]} bytes, while file length is ${pdfBytes.length} bytes (trailing incremental update or modification).`);
    }

    // Extract /Contents hex payload located between ByteRange gap [br[0]+br[1] .. br[2]]
    const gapStart = br[0] + br[1];
    const gapEnd = br[2];
    const gapText = gapStart < gapEnd && gapEnd <= latin1.length ? latin1.slice(gapStart, gapEnd) : '';
    const hexMatch = /<\s*([0-9a-fA-F\s]+)\s*>/.exec(gapText);

    if (!hexMatch) {
      signatures.push({
        fieldName,
        status: 'unable_to_verify',
        statusLabel: statusToLabel('unable_to_verify'),
        signerName: extractPdfStringProp(dictSlice, 'Name'),
        issuerName: null,
        serialNumberHex: null,
        signingTime: pdfSigningTime,
        certNotBefore: null,
        certNotAfter: null,
        isExpired: false,
        digestAlgorithm: null,
        signatureAlgorithm: null,
        byteRange: br,
        coversWholeDocument,
        cryptographicallyValid: null,
        trustEstablished: false,
        reason,
        location,
        details: [...details, 'Could not extract PKCS#7/CMS hex payload from ByteRange gap.'],
      });
      continue;
    }

    // Trim trailing zero padding typical in PDF /Contents placeholders
    const cmsBytes = hexToBytes(hexMatch[1]!);
    const rootNode = readDerNode(cmsBytes, 0);
    const signedData = rootNode?.children?.[1]?.children?.[0];
    if (!signedData?.children || signedData.children.length < 4) {
      signatures.push({
        fieldName,
        status: 'unable_to_verify',
        statusLabel: statusToLabel('unable_to_verify'),
        signerName: null,
        issuerName: null,
        serialNumberHex: null,
        signingTime: pdfSigningTime,
        certNotBefore: null,
        certNotAfter: null,
        isExpired: false,
        digestAlgorithm: null,
        signatureAlgorithm: null,
        byteRange: br,
        coversWholeDocument,
        cryptographicallyValid: null,
        trustEstablished: false,
        reason,
        location,
        details: [...details, 'Signature payload is not a supported ASN.1 DER CMS SignedData structure.'],
      });
      continue;
    }

    // Locate certificates ([0] IMPLICIT) and signerInfos (last SET)
    const certsWrapper = signedData.children.find((c) => c.tag === 0xa0);
    const certs: ParsedCertSummary[] = [];
    if (certsWrapper?.children) {
      for (const cn of certsWrapper.children) {
        const parsed = parseCertificate(cmsBytes, cn);
        if (parsed) certs.push(parsed);
      }
    }
    const leafCert = certs[0] ?? null;

    const signerInfosSet = [...signedData.children].reverse().find((c) => c.tag === 0x31);
    const signerInfo = signerInfosSet?.children?.[0];
    const digestAlgNode = signerInfo?.children?.[2];
    const digestOid = digestAlgNode?.children?.[0] ? oidToString(cmsBytes, digestAlgNode.children[0]) : '';
    const digestInfo = DIGEST_OID_MAP[digestOid] ?? null;

    let pos = 3;
    let signedAttrsNode: AsnNode | null = null;
    if (signerInfo?.children?.[pos]?.tag === 0xa0) {
      signedAttrsNode = signerInfo.children[pos]!;
      pos++;
    }
    const sigAlgNode = signerInfo?.children?.[pos];
    const sigOid = sigAlgNode?.children?.[0] ? oidToString(cmsBytes, sigAlgNode.children[0]) : '';
    const sigAlgName = SIG_OID_NAMES[sigOid] ?? (sigOid || 'Unknown');
    const sigValueNode = signerInfo?.children?.[pos + 1];

    const now = Date.now();
    const isExpired = Boolean(leafCert?.notAfter && leafCert.notAfter.getTime() < now);
    if (isExpired) {
      details.push(`Signer certificate expired on ${leafCert!.notAfter!.toISOString().slice(0, 10)}.`);
    }

    // Verify digest & cryptographic signature using Web Crypto (when supported offline)
    let cryptographicallyValid: boolean | null = null;
    let digestMatches = true;
    const signedBytes = concatByteRange(pdfBytes, br);

    if (signedBytes && digestInfo && sigValueNode && leafCert?.spkiBytes && typeof crypto !== 'undefined' && crypto.subtle) {
      try {
        const computedDigest = new Uint8Array(await crypto.subtle.digest(digestInfo.webCrypto, signedBytes as BufferSource));
        let dataToVerify: Uint8Array = signedBytes;

        if (signedAttrsNode) {
          // Extract messageDigest attribute (OID 1.2.840.113549.1.9.4)
          let embeddedDigest: Uint8Array | null = null;
          for (const attr of signedAttrsNode.children ?? []) {
            const aOid = attr.children?.[0] ? oidToString(cmsBytes, attr.children[0]) : '';
            if (aOid === '1.2.840.113549.1.9.4') {
              const oct = attr.children?.[1]?.children?.[0];
              if (oct) embeddedDigest = cmsBytes.subarray(oct.contentStart, oct.end);
            }
          }
          if (embeddedDigest) {
            digestMatches = buffersEqual(computedDigest, embeddedDigest);
            if (!digestMatches) {
              details.push('PDF content digest does NOT match the signed messageDigest attribute.');
            }
          }
          // Per RFC 5652 §5.4, replace implicit [0] tag (0xa0) with SET tag (0x31) when verifying signedAttrs
          const attrsDer = new Uint8Array(cmsBytes.subarray(signedAttrsNode.start, signedAttrsNode.end));
          attrsDer[0] = 0x31;
          dataToVerify = attrsDer;
        }

        const sigBytes = new Uint8Array(cmsBytes.subarray(sigValueNode.contentStart, sigValueNode.end));
        if (sigAlgName.startsWith('RSA')) {
          const key = await crypto.subtle.importKey(
            'spki',
            new Uint8Array(leafCert.spkiBytes) as BufferSource,
            { name: 'RSASSA-PKCS1-v1_5', hash: digestInfo.webCrypto },
            false,
            ['verify'],
          );
          cryptographicallyValid = await crypto.subtle.verify(
            'RSASSA-PKCS1-v1_5',
            key,
            sigBytes as BufferSource,
            dataToVerify as BufferSource,
          );
          if (cryptographicallyValid) {
            details.push(`RSA/${digestInfo.name} cryptographic signature verified locally via Web Crypto.`);
          } else {
            details.push(`RSA/${digestInfo.name} signature verification failed.`);
          }
        } else {
          details.push(`Algorithm "${sigAlgName}" requires additional root/curve parameters not enabled offline.`);
        }
      } catch (err) {
        details.push(`Web Crypto verification error: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      details.push('Digest/signature algorithm or Web Crypto API unavailable for offline verification.');
    }

    let status: SignatureStatus = 'unable_to_verify';
    if (cryptographicallyValid === false) {
      status = 'invalid';
    } else if (!digestMatches || (cryptographicallyValid === true && !coversWholeDocument)) {
      status = 'modified';
    } else if (cryptographicallyValid === true) {
      status = 'valid_untrusted'; // Never claim trusted without an explicit root trust store!
      details.push('Certificate chain trust and CRL/OCSP revocation could not be verified offline.');
    } else if (!coversWholeDocument) {
      status = 'modified';
    }

    signatures.push({
      fieldName,
      status,
      statusLabel: statusToLabel(status),
      signerName: leafCert?.subjectCn ?? null,
      issuerName: leafCert?.issuerCn ?? null,
      serialNumberHex: leafCert?.serialHex ?? null,
      signingTime: pdfSigningTime,
      certNotBefore: leafCert?.notBefore ? leafCert.notBefore.toISOString().slice(0, 10) : null,
      certNotAfter: leafCert?.notAfter ? leafCert.notAfter.toISOString().slice(0, 10) : null,
      isExpired,
      digestAlgorithm: digestInfo?.name ?? (digestOid || null),
      signatureAlgorithm: sigAlgName,
      byteRange: br,
      coversWholeDocument,
      cryptographicallyValid,
      trustEstablished: false,
      reason,
      location,
      details,
    });
  }

  // Worst status wins across multiple signatures
  const priority: Record<SignatureStatus, number> = {
    invalid: 5,
    modified: 4,
    unable_to_verify: 3,
    valid_untrusted: 2,
    valid_trusted: 1,
  };
  const overallStatus = signatures.reduce<SignatureStatus>(
    (acc, cur) => (priority[cur.status] > priority[acc] ? cur.status : acc),
    signatures[0]!.status,
  );

  return {
    fileName,
    fileSizeBytes: pdfBytes.byteLength,
    signatureCount: signatures.length,
    visibleSignatureHint: false,
    overallStatus,
    signatures,
    limitations,
    durationMs: Number((performance.now() - t0).toFixed(2)),
  };
}

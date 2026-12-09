/**
 * Encryption for stored platform tokens, and signed short-lived tokens for
 * the OAuth round trip and for the public media links platforms fetch.
 *
 * Keys are derived from BETTER_AUTH_SECRET with HKDF, one per purpose, so no
 * extra secret has to be set up and a token signed for one purpose can never
 * be replayed as another. Rotating BETTER_AUTH_SECRET therefore also means
 * reconnecting every social account.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Purpose = "integration-credentials" | "oauth-state" | "public-media";

function rootSecret(): string {
	const secret = process.env.BETTER_AUTH_SECRET;
	if (!secret) throw new Error("BETTER_AUTH_SECRET is not set.");
	return secret;
}

async function deriveKey(
	purpose: Purpose,
	usage: "aes" | "hmac",
): Promise<CryptoKey> {
	const material = await crypto.subtle.importKey(
		"raw",
		encoder.encode(rootSecret()),
		"HKDF",
		false,
		["deriveKey"],
	);
	return crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: encoder.encode("negarit"),
			info: encoder.encode(`negarit:${purpose}:v1`),
		},
		material,
		usage === "aes"
			? { name: "AES-GCM", length: 256 }
			: { name: "HMAC", hash: "SHA-256", length: 256 },
		false,
		usage === "aes" ? ["encrypt", "decrypt"] : ["sign", "verify"],
	);
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	const padded = text.replace(/-/g, "+").replace(/_/g, "/");
	const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
	return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Ciphertext for the `integrations.credentials` column: `v1.<iv>.<data>`. */
export async function encryptCredentials(value: unknown): Promise<string> {
	const key = await deriveKey("integration-credentials", "aes");
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv },
		key,
		encoder.encode(JSON.stringify(value)),
	);
	return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(data))}`;
}

export async function decryptCredentials<T>(stored: string): Promise<T> {
	const [version, iv, data] = stored.split(".");
	if (version !== "v1" || !iv || !data) {
		throw new Error("Stored credentials are in an unknown format.");
	}
	const key = await deriveKey("integration-credentials", "aes");
	const plain = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: fromBase64Url(iv) },
		key,
		fromBase64Url(data),
	);
	return JSON.parse(decoder.decode(plain)) as T;
}

/** A signed, expiring token carrying `payload`: `<data>.<signature>`. */
export async function signToken(
	purpose: Exclude<Purpose, "integration-credentials">,
	payload: Record<string, unknown>,
	ttlSeconds: number,
): Promise<string> {
	const body = toBase64Url(
		encoder.encode(
			JSON.stringify({
				...payload,
				exp: Math.floor(Date.now() / 1000) + ttlSeconds,
			}),
		),
	);
	const key = await deriveKey(purpose, "hmac");
	const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
	return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The payload, or null when the token is forged, malformed or expired. */
export async function verifyToken<T extends Record<string, unknown>>(
	purpose: Exclude<Purpose, "integration-credentials">,
	token: string,
): Promise<T | null> {
	const [body, signature] = token.split(".");
	if (!body || !signature) return null;
	try {
		const key = await deriveKey(purpose, "hmac");
		// verify() compares in constant time.
		const valid = await crypto.subtle.verify(
			"HMAC",
			key,
			fromBase64Url(signature),
			encoder.encode(body),
		);
		if (!valid) return null;
		const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as T & {
			exp?: number;
		};
		if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) {
			return null;
		}
		return payload;
	} catch {
		return null;
	}
}

/** The app's public origin, which platforms call back to and fetch media from. */
export function appOrigin(): string {
	const base = process.env.BETTER_AUTH_URL;
	if (!base) throw new Error("BETTER_AUTH_URL is not set.");
	return base.replace(/\/+$/, "");
}

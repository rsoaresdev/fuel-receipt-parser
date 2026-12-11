/**
 * Which way round this device writes a numeric date.
 *
 * The last resort when a receipt prints `08/09/2026` and settles nothing about
 * it: no four-digit year, no component over twelve, no month spelled out, no
 * sibling date that settled itself. See rule 5 in `dates.ts`.
 *
 * It is evidence about the READER and not about the till, which is why it is
 * asked last and why a date resolved this way comes back with a lower
 * confidence for the caller to act on. Still much better than a coin
 * toss: somebody scanning a receipt is usually standing in the country that
 * printed it.
 *
 * Asked of `Intl` rather than of a table of locales, because the answer is a
 * property of the reader's whole region setting and not of their language -
 * an English speaker living in Lisbon writes the day first. Wrapped because
 * `Intl` is not guaranteed on every JavaScript engine, and an
 * unknown answer is a perfectly good one here.
 */

import { CURRENCIES } from "./currencies.js";
import type { ScanContext } from "./types.js";

const COUNTRY_CURRENCIES: Record<string, string> = Object.fromEntries(
	Object.entries({
		// Bulgaria joined the euro on 1 January 2026; older receipts still name лв.
		EUR: "PT ES FR IT DE AT BE NL IE FI LU MT CY EE LV LT SK SI GR HR BG AD MC SM VA",
		GBP: "GB GG JE IM",
		USD: "US EC SV PA PR TL",
		AUD: "AU KI NR TV",
		CAD: "CA",
		NZD: "NZ CK NU",
		BRL: "BR",
		MXN: "MX",
		CHF: "CH LI",
		NOK: "NO",
		SEK: "SE",
		DKK: "DK FO GL",
		ISK: "IS",
		PLN: "PL",
		CZK: "CZ",
		HUF: "HU",
		RON: "RO",
		RSD: "RS",
		TRY: "TR",
		UAH: "UA",
		MDL: "MD",
		RUB: "RU",
		ARS: "AR",
		COP: "CO",
		CLP: "CL",
		PEN: "PE",
		UYU: "UY",
		BOB: "BO",
		PYG: "PY",
		DOP: "DO",
		CRC: "CR",
		GTQ: "GT",
		HNL: "HN",
		JPY: "JP",
		CNY: "CN",
		KRW: "KR",
		INR: "IN",
		SGD: "SG",
		BND: "BN",
		HKD: "HK",
		MOP: "MO",
		MYR: "MY",
		THB: "TH",
		IDR: "ID",
		PHP: "PH",
		TWD: "TW",
		VND: "VN",
		PKR: "PK",
		AED: "AE",
		SAR: "SA",
		QAR: "QA",
		KWD: "KW",
		BHD: "BH",
		OMR: "OM",
		JOD: "JO",
		ILS: "IL",
		EGP: "EG",
		MAD: "MA",
		ZAR: "ZA LS NA SZ",
		NGN: "NG",
		KES: "KE",
	}).flatMap(([currency, countries]) =>
		countries.split(" ").map((country) => [country, currency]),
	),
);

/** The currency a country prices fuel in, when the table knows it. */
export function countryCurrency(country?: string): string | undefined {
	return COUNTRY_CURRENCIES[country?.toUpperCase() ?? ""];
}

/** Script selection is independent of the interface language. */
export function receiptRecognitionLanguage(
	country: string,
	language: string,
): string {
	return (
		(
			{
				CN: "zh",
				TW: "zh",
				HK: "zh",
				JP: "ja",
				KR: "ko",
				IN: "hi",
				NP: "ne",
			} as Record<string, string>
		)[country.toUpperCase()] ?? language
	);
}

/**
 * Codes that are also everyday words (`Bob's Garage`, a car wash `mop`), read
 * only in capitals, the way a till prints an ISO code.
 */
const WORD_CODES = new Set(["BOB", "MOP"]);

const CURRENCY_CODES = CURRENCIES.map(({ code }) => ({
	code,
	pattern: new RegExp(`\\b${code}\\b`, WORD_CODES.has(code) ? "" : "i"),
}));

/** Derive shared symbols once from the catalogue, retaining ambiguous candidates. */
const CURRENCY_SYMBOLS = (() => {
	const aliases = new Map<string, Set<string>>();
	const add = (mark: string, code: string) => {
		const key = mark.toLowerCase();
		const candidates = aliases.get(key) ?? new Set<string>();
		candidates.add(code);
		aliases.set(key, candidates);
	};
	for (const { code, symbol } of CURRENCIES) {
		// A bare L on a fuel receipt is volume evidence, not Moldovan or
		// Honduran currency, and a bare Q is a brand (Q8) as often as quetzales;
		// the country still settles both when the receipt prints no code.
		if (symbol !== "L" && symbol !== "Q") add(symbol, code);
		if (symbol.endsWith("$") && code !== "BRL") add("$", code);
		if (symbol === "kr" || symbol === "kr.") {
			add("kr", code);
			add("kr.", code);
		}
	}
	// Printed variants beyond the catalogue's display symbols.
	add("US$", "USD");
	add("C$", "CAD");
	add("lei", "MDL");
	// Uruguay prints a bare $ as often as $U.
	add("$", "UYU");
	add("bs.", "BOB");
	add("gs", "PYG");
	add("gs.", "PYG");
	add("руб", "RUB");
	add("руб.", "RUB");
	// The local words a till prints where a catalogue would print a symbol.
	add("rs", "INR");
	add("rs.", "INR");
	add("rs", "PKR");
	add("rs.", "PKR");
	add("円", "JPY");
	add("원", "KRW");
	add("元", "CNY");
	add("元", "TWD");
	add("tl", "TRY");
	add("rp", "IDR");
	add("baht", "THB");
	add("zl", "PLN");
	add("dhs", "AED");
	add("dh", "MAD");
	return [...aliases]
		.sort(([a], [b]) => b.length - a.length)
		.map(([mark, candidates]) => {
			const escaped = mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			return {
				escaped,
				pattern: new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])`, "iu"),
				candidates: [...candidates],
			};
		});
})();

/** Shared regex fragment for currency marks beside amounts and unit prices. */
export const CURRENCY_PATTERN = [
	...new Set([
		...CURRENCIES.map(({ code }) => code.toLowerCase()),
		...CURRENCY_SYMBOLS.map(({ escaped }) => escaped),
	]),
]
	.sort((a, b) => b.length - a.length)
	.join("|");

/** An ambiguous symbol is still evidence that a line contains an amount. */
export function hasReceiptCurrency(text: string): boolean {
	return (
		CURRENCY_CODES.some(({ pattern }) => pattern.test(text)) ||
		CURRENCY_SYMBOLS.some(({ pattern }) => pattern.test(text))
	);
}

/** Explicit ISO codes outrank symbols. An ambiguous symbol needs compatible context. */
export function receiptCurrency(
	text: string,
	context: ScanContext = {},
): string | null {
	const codes = CURRENCY_CODES.filter(({ pattern }) => pattern.test(text));
	if (codes.length) return codes.length === 1 ? codes[0].code : null;
	for (const { pattern, candidates } of CURRENCY_SYMBOLS) {
		if (!pattern.test(text)) continue;
		if (candidates.length === 1) return candidates[0];
		// The currency the caller names outranks the one its country implies.
		const expected = context.currency ?? countryCurrency(context.country);
		return expected && candidates.includes(expected) ? expected : null;
	}
	return null;
}

export function regionDateOrder(
	country?: string,
): "dmy" | "mdy" | "ymd" | undefined {
	if (country) {
		const code = country.toUpperCase();
		if (["US", "PH", "BZ", "FM", "PW"].includes(code)) return "mdy";
		// Year first, so `26/10/31` is the 31st of October 2026.
		if (["JP", "CN", "KR", "TW", "HU", "LT", "MN"].includes(code)) return "ymd";
		return "dmy";
	}
	try {
		const parts = new Intl.DateTimeFormat(undefined, {
			year: "numeric",
			month: "numeric",
			day: "numeric",
		}).formatToParts(new Date(2026, 0, 2));
		const day = parts.findIndex((part) => part.type === "day");
		const month = parts.findIndex((part) => part.type === "month");
		const year = parts.findIndex((part) => part.type === "year");
		if (day < 0 || month < 0) return undefined;
		if (year >= 0 && year < month) return "ymd";
		return day < month ? "dmy" : "mdy";
	} catch {
		return undefined;
	}
}

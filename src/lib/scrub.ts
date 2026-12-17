import {
  createKnownValuesRule, CREDENTIAL_PATTERNS, HOME_PATH_PATTERNS, PII_PATTERNS, Scrubber,
} from '@heroku/js-blanket'

/** Replaces sensitive content in a string. */
export type TextScrubber = (text: string) => string

/**
 * A value shorter than this replaces the whole text it appears in, since
 * replacing it in place could also replace ordinary words.
 */
const MIN_SCRUBBED_VALUE_LENGTH = 4

/**
 * How a known value may be written: js-blanket's defaults (JSON- and
 * inspect-escaped, URL-encoded, newlines written either way), plus hex for the
 * macOS `security -i` commands and base64 for Windows PowerShell and for Basic
 * credentials.
 */
const VALUE_VARIANTS = ['json', 'inspect', 'url', 'newlines', 'hex', 'base64'] as const

/**
 * Builds a function that replaces the known sensitive values, in any case and in
 * any of their {@link VALUE_VARIANTS}, and inline credentials such as a
 * `Bearer` token. With `personalData`, it also replaces email addresses and
 * other personal data, and the user name in home directory paths.
 *
 * The inline credential patterns don't catch a raw secret with no prefix, so
 * callers pass every live credential in `sensitiveValues`.
 */
export function createTextScrubber(
  sensitiveValues: readonly string[],
  {personalData = false}: {personalData?: boolean} = {},
): TextScrubber {
  const scrubber = new Scrubber({
    patterns: [
      createKnownValuesRule(sensitiveValues, {
        caseInsensitive: true, minLength: MIN_SCRUBBED_VALUE_LENGTH, onShort: 'drop', variants: VALUE_VARIANTS,
      }),
      ...CREDENTIAL_PATTERNS,
      ...(personalData ? [...PII_PATTERNS, ...HOME_PATH_PATTERNS] : []),
    ],
  })
  return text => scrubber.scrubText(text).text
}

/**
 * Scrubs a credential store's error text: the known sensitive values, inline
 * credentials, personal data, and the user name in home directory paths.
 */
export function scrubDiagnostic(text: string, sensitiveValues: readonly string[]): string {
  return createTextScrubber(sensitiveValues, {personalData: true})(text)
}

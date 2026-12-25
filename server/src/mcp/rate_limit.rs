use chrono::{DateTime, Duration, Utc};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

static MCP_REQUESTS: OnceLock<Mutex<HashMap<String, Vec<DateTime<Utc>>>>> = OnceLock::new();

fn mcp_requests_map() -> &'static Mutex<HashMap<String, Vec<DateTime<Utc>>>> {
    MCP_REQUESTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Requests an account may make in a minute, unless the server is told otherwise.
pub const REQUESTS_PER_MINUTE: usize = 60;

/// The limits of the agent door. The server reads them once, when it starts: a
/// variable that changes afterwards moves no limit.
#[derive(Debug, Clone, Copy)]
pub struct McpLimits {
    /// Requests one signed-in account may make in `window`.
    pub max_requests: usize,
    /// Attempts one address may make in `window`, before its token is looked up.
    pub max_auth_attempts: usize,
    pub window: Duration,
}

impl McpLimits {
    pub fn from_env() -> Self {
        let per_minute = |key: &str, default: usize| {
            std::env::var(key)
                .ok()
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(default)
                .max(1)
        };
        Self {
            max_requests: per_minute("MCP_RATE_LIMIT_PER_MINUTE", REQUESTS_PER_MINUTE),
            max_auth_attempts: per_minute("MCP_AUTH_RATE_LIMIT_PER_MINUTE", 120),
            window: Duration::minutes(1),
        }
    }
}

pub fn admit_request(limits: &McpLimits, key: &str, now: DateTime<Utc>) -> bool {
    let window_start = now - limits.window;
    let mut map = match mcp_requests_map().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };

    map.retain(|_, requests| {
        requests.retain(|ts| *ts > window_start);
        !requests.is_empty()
    });

    let requests = map.entry(key.to_string()).or_default();
    if requests.len() >= limits.max_requests {
        return false;
    }
    requests.push(now);
    true
}

static MCP_AUTH_ATTEMPTS: OnceLock<Mutex<HashMap<String, Vec<DateTime<Utc>>>>> = OnceLock::new();

fn mcp_auth_attempts_map() -> &'static Mutex<HashMap<String, Vec<DateTime<Utc>>>> {
    MCP_AUTH_ATTEMPTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Pre-auth, per-IP throttle for the MCP endpoint. Runs BEFORE the token DB
/// lookups so a flood of bogus bearer tokens cannot force two unbounded SELECTs
/// (and a write) per request against single-writer SQLite (B-MED-3). Deliberately
/// looser than the per-user limiter, which still applies after authentication.
pub fn admit_auth_attempt(limits: &McpLimits, ip_key: &str, now: DateTime<Utc>) -> bool {
    let window_start = now - limits.window;
    let mut map = match mcp_auth_attempts_map().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };

    map.retain(|_, attempts| {
        attempts.retain(|ts| *ts > window_start);
        !attempts.is_empty()
    });

    let attempts = map.entry(ip_key.to_string()).or_default();
    if attempts.len() >= limits.max_auth_attempts {
        return false;
    }
    attempts.push(now);
    true
}

static MCP_TOKEN_TOUCHED: OnceLock<Mutex<HashMap<i64, DateTime<Utc>>>> = OnceLock::new();

fn mcp_token_touched_map() -> &'static Mutex<HashMap<i64, DateTime<Utc>>> {
    MCP_TOKEN_TOUCHED.get_or_init(|| Mutex::new(HashMap::new()))
}

const TOUCH_DEBOUNCE_MINUTES: i64 = 5;

/// Returns true at most once per debounce window per token, so recording a token's
/// last-used time does not force a SQLite write on every single request (B-MED-3).
pub fn should_touch_token(token_id: i64, now: DateTime<Utc>) -> bool {
    let window_start = now - Duration::minutes(TOUCH_DEBOUNCE_MINUTES);
    let mut map = match mcp_token_touched_map().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    map.retain(|_, ts| *ts > window_start);
    if map.get(&token_id).is_some_and(|ts| *ts > window_start) {
        return false;
    }
    map.insert(token_id, now);
    true
}

/// Clear all in-memory rate-limit state (per-user buckets, per-IP pre-auth buckets,
/// and the last-used touch debounce). Intended as a test/maintenance hook so
/// integration tests, which share one process and reuse small autoincrement user
/// and token ids across fresh databases, can start each case from a clean slate.
pub fn reset_rate_limit_state() {
    for map in [mcp_requests_map(), mcp_auth_attempts_map()] {
        let mut guard = match map.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard.clear();
    }
    let mut touched = match mcp_token_touched_map().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    touched.clear();
}

#[cfg(test)]
pub fn tracked_key_count() -> usize {
    let map = match mcp_requests_map().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    map.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    // The buckets belong to the whole process, so each test has a key of its own.
    const LIMITS: McpLimits = McpLimits {
        max_requests: 2,
        max_auth_attempts: 1,
        window: Duration::minutes(1),
    };

    #[test]
    fn a_request_past_the_limit_is_refused() {
        let now = Utc::now();
        assert!(admit_request(&LIMITS, "client:user", now));
        assert!(admit_request(&LIMITS, "client:user", now));
        assert!(!admit_request(&LIMITS, "client:user", now));
    }

    #[test]
    fn an_attempt_counts_until_the_window_has_passed() {
        let first = Utc::now();
        assert!(admit_auth_attempt(&LIMITS, "192.0.2.1", first));
        let last_moment = first + LIMITS.window - Duration::milliseconds(1);
        assert!(!admit_auth_attempt(&LIMITS, "192.0.2.1", last_moment));
        assert!(admit_auth_attempt(
            &LIMITS,
            "192.0.2.1",
            first + LIMITS.window
        ));
    }

    #[test]
    fn the_server_counts_over_a_minute() {
        assert_eq!(McpLimits::from_env().window, Duration::minutes(1));
    }

    #[test]
    fn stale_keys_are_evicted_when_new_requests_arrive() {
        let now = Utc::now();
        let stale = now - Duration::minutes(2);
        assert!(admit_request(&LIMITS, "same:key", stale));
        assert!(admit_request(&LIMITS, "same:key", stale));
        assert!(admit_request(&LIMITS, "same:key", now));
    }
}

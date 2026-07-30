//! Kanban board placements for a channel's threads (kind:40101).
//!
//! Each drag publishes one event per card rather than replacing a whole-board
//! document, so two people moving two different cards never clobber each other.
//! Reads therefore have to fold the event stream down to one placement per
//! thread, which is what [`get_thread_board`] does.

use std::collections::HashMap;

use nostr::{EventBuilder, Kind, Tag};
use tauri::State;

use crate::{
    app_state::AppState,
    relay::{query_relay, submit_event},
};

/// Kind 40101 — place one thread in a column of a channel's board.
///
/// Lives here rather than beside its siblings in `events.rs` only because that
/// module sits on the desktop file-size ratchet and may not grow.
fn build_set_thread_board_card(
    channel_id: uuid::Uuid,
    thread_root_id: nostr::EventId,
    content: &str,
) -> Result<EventBuilder, String> {
    let tags = vec![
        Tag::parse(vec!["h", &channel_id.to_string()]).map_err(|e| format!("invalid tag: {e}"))?,
        Tag::parse(vec!["e", &thread_root_id.to_hex()]).map_err(|e| format!("invalid tag: {e}"))?,
    ];
    Ok(EventBuilder::new(
        Kind::Custom(buzz_core_pkg::kind::KIND_THREAD_BOARD_CARD as u16),
        content,
    )
    .tags(tags))
}

/// Upper bound on placement events fetched per board read.
///
/// Every move appends an event, so a long-lived board accumulates history well
/// past its card count. The fold keeps the newest placement per thread, and the
/// relay returns newest-first, so a truncated page still yields correct current
/// placements for the most recently moved cards — the ones a user is looking at.
const BOARD_QUERY_LIMIT: u32 = 2000;

/// Read current board placements for a channel, one per thread.
///
/// Folds the placement event stream by thread id, keeping the newest event for
/// each. Ties on `created_at` (same-second moves) break on the larger event id
/// so that every client folds an identical stream to an identical board instead
/// of disagreeing about who won.
#[tauri::command]
pub async fn get_thread_board(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let events = query_relay(
        &state,
        &[serde_json::json!({
            "kinds": [buzz_core_pkg::kind::KIND_THREAD_BOARD_CARD],
            "#h": [channel_id],
            "limit": BOARD_QUERY_LIMIT,
        })],
    )
    .await?;

    // thread id → winning (created_at, event id hex, column, position)
    let mut winners: HashMap<String, (u64, String, String, f64)> = HashMap::new();

    for event in &events {
        let Some(thread_id) = event.tags.iter().find_map(|t| {
            let s = t.as_slice();
            if s.len() >= 2 && s[0] == "e" {
                Some(s[1].clone())
            } else {
                None
            }
        }) else {
            // A placement with no thread reference cannot be rendered; skip it
            // rather than failing the whole board read.
            continue;
        };

        let Some((column, position)) = parse_placement(&event.content) else {
            continue;
        };

        let created_at = event.created_at.as_secs();
        let id_hex = event.id.to_hex();

        let is_newer = match winners.get(&thread_id) {
            None => true,
            Some((best_created_at, best_id, _, _)) => {
                (created_at, &id_hex) > (*best_created_at, best_id)
            }
        };

        if is_newer {
            winners.insert(thread_id, (created_at, id_hex, column, position));
        }
    }

    let cards: Vec<serde_json::Value> = winners
        .into_iter()
        .map(|(thread_id, (updated_at, _id, column, position))| {
            serde_json::json!({
                "thread_id": thread_id,
                "column": column,
                "position": position,
                "updated_at": updated_at,
            })
        })
        .collect();

    Ok(serde_json::json!({ "cards": cards }))
}

/// Parse a placement payload into `(column, position)`.
///
/// Returns `None` for anything unreadable — a malformed or future-shaped
/// payload leaves the thread unplaced (first column) instead of breaking the
/// board for every other card.
fn parse_placement(content: &str) -> Option<(String, f64)> {
    let value: serde_json::Value = serde_json::from_str(content).ok()?;
    let column = value.get("column")?.as_str()?.to_string();
    if column.is_empty() {
        return None;
    }
    // A placement without a position still belongs in its column; sort it to
    // the top rather than discarding the move.
    let position = value
        .get("position")
        .and_then(|p| p.as_f64())
        .unwrap_or(0.0);
    if !position.is_finite() {
        return None;
    }
    Some((column, position))
}

/// Move one thread to `column` at `position` on the channel's board.
#[tauri::command]
pub async fn set_thread_board_card(
    channel_id: String,
    thread_id: String,
    column: String,
    position: f64,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let uuid = uuid::Uuid::parse_str(&channel_id)
        .map_err(|_| format!("invalid channel UUID: {channel_id}"))?;
    let thread_root_id = nostr::EventId::from_hex(&thread_id)
        .map_err(|_| format!("invalid thread event id: {thread_id}"))?;
    if column.trim().is_empty() {
        return Err("column must not be empty".to_string());
    }
    if !position.is_finite() {
        return Err(format!("position must be finite (got {position})"));
    }

    let content = serde_json::json!({ "column": column, "position": position }).to_string();
    let builder = build_set_thread_board_card(uuid, thread_root_id, &content)?;
    let result = submit_event(builder, &state).await?;

    Ok(serde_json::json!({
        "ok": true,
        "event_id": result.event_id,
    }))
}

#[cfg(test)]
mod tests {
    use super::parse_placement;

    #[test]
    fn parses_a_well_formed_placement() {
        let parsed = parse_placement(r#"{"column":"in_progress","position":2048}"#);
        assert_eq!(parsed, Some(("in_progress".to_string(), 2048.0)));
    }

    #[test]
    fn defaults_a_missing_position_to_the_top_of_the_column() {
        let parsed = parse_placement(r#"{"column":"done"}"#);
        assert_eq!(parsed, Some(("done".to_string(), 0.0)));
    }

    #[test]
    fn rejects_payloads_that_cannot_place_a_card() {
        for content in [
            "",
            "not json",
            "{}",
            r#"{"column":""}"#,
            r#"{"column":42,"position":1}"#,
            r#"{"position":1}"#,
        ] {
            assert_eq!(parse_placement(content), None, "should reject {content:?}");
        }
    }
}

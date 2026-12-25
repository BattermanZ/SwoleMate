//! How long a text is, for every limit on what a person types.

/// The length of a text in characters, which is what the messages of the
/// limits name. `str::len` counts bytes: a letter with an accent has two, and
/// a text would be refused before the length its message gives.
pub fn characters(text: &str) -> usize {
    text.chars().count()
}

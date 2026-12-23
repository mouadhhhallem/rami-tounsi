// Pure card, meld and table rules ported from engine/rami-engine.js and
// engine/rami-table.js. No I/O, no globals.

pub mod cards;
pub mod table;

#[cfg(test)]
mod tests;

pub use cards::*;
pub use table::*;

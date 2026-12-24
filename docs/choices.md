# Choices made while the owner was away

Each entry is something a ticket session chose alone that changes what a figure or a screen means. The owner reads this list when the work goes live and says yes or no to each.

An entry has four lines: what the owner sees, what was chosen, what the other option was, and the ticket.

<!-- Add entries below, newest last. -->

## Letters from other alphabets show in the device's font

- **What you see:** a name or a note typed with a letter from outside the Western European alphabets (ł, ő, Cyrillic, Vietnamese) shows that letter in the phone's own font, next to Onest. Everything else looks as before.
- **Chosen:** the app carries the character sets its screens and its data use: Onest latin, math and symbols, and Instrument Serif italic latin, 99.5 kB in all. Of the 4,576 text values in the copy of 24 December 2026, none holds a letter from another alphabet.
- **Other option:** also carry Onest's latin-ext, vietnamese and two cyrillic sets and Instrument Serif's latin-ext italic, 79.7 kB more, kept on every phone.
- **Ticket:** #20.

## Every page still loads the analytics script

- **What you see:** nothing on screen. On every page, the built app still fetches one script from `analytics.battercloud.cc`, as it did before.
- **Chosen:** #20 removed every request to Google's font servers and left the analytics script alone. Its first acceptance box asked for no request to any other address than the app's, and was narrowed to leave that script out.
- **Other option:** remove the analytics script, or serve it from the app's own address, so that a page asks nothing of any other address.
- **Ticket:** #20.

## The next set after a correction or a removal

- **What you see:** you correct a set you already logged, or remove one, and the fields for the next set stay as they were. Once you leave Today and come back, reload, or open the session on another device, they show the last set in the list: the corrected values if it was that set, or the first set of last time if none is left.
- **Chosen:** a correction never moves the fields under your fingers, and nothing but the logged sets is kept for a reload.
- **Other option:** move the fields to the corrected values at once, so that a reload never changes them.
- **Ticket:** #25.

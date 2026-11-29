# Learning System

A personal learning app that runs on your own Mac. The review side works like Anki (decks, cards, Again / Hard / Good / Easy, spaced intervals) and can bring in an existing Anki collection.

## Start it

Double-click `Learning System.command`, or run:

```
npm install
npm start
```

Then open http://localhost:4318. Only this computer can reach it.

## What is here

- **Today**: what is due across all decks, with a full session or a 3-minute one.
- **Decks**: New / Learn / Due per deck, sub-decks, and import from Anki.
- **Review**: Space shows the answer, 1 to 4 grade it, Z undoes, E edits, `-` buries, `@` suspends.
- **Add**: Basic, Cloze, Case and Type-the-answer cards.
- **Browse**: search with `deck:Name`, `is:due`, `is:new`, `is:suspended`, `is:leech`, `tag:x`, `added:7`, or plain words.
- **Stats**: today, reviews due over the next 21 days, days studied, card counts, answers.
- **Options** per deck: daily limits, learning steps, leeches, desired retention.

Scheduling uses FSRS (the `ts-fsrs` library) with Anki-style learning steps.

## Your data

Everything lives in `data/`: one SQLite file and a `media` folder. Back up that folder to back up the app. It is not committed to git.

Importing from Anki only reads Anki's files. Run it again at any time to bring in new cards; cards already here are left alone.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Build and run the app on port 4318 |
| `npm run dev` | Development mode with live reload |
| `npm test` | Run the tests |
| `npm run import:anki` | Import the Anki collection from the command line |
| `npm run seed` | Add the small Copywriting starter deck |

See `PLAN.md` for the research behind the design and the roadmap.

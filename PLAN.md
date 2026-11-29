# Learning System: plan and roadmap

Figma: https://www.figma.com/design/8NkvHzmYucEMQov4EBwvsw
Screens: `design/shots/`

## 1. The answer the app is built on

GPT-6.2 Astra, Grok 4.7 and Gemini 4 Neon researched the question separately, then argued out their disagreements in a roundtable. They agree on this:

- **Books would still exist, but nobody would study by reading them front to back.** The book stays as the author's fixed argument. The study path becomes a set of ideas, prerequisites and questions that a tutor walks you through, starting from what you already know.
- **The brain does not get faster.** You hold about four new things in mind at once. You keep what you pull out of memory, explain and use, across several days, with sleep in between. No interface changes that.
- **So speed comes from cutting waste, not from compressing learning.** No rereading what you know, no filler, no difficulty mismatch. Every minute goes to recalling, explaining and applying.
- **AI is the risk as much as the tool.** In the best field trial (Bastani 2025, about 1,000 students), a plain chatbot raised practice scores 48% and lowered the later unaided exam by 17%. A tutor that withheld answers removed the harm. This is the reason for every rule in section 5.
- **Bloom's "2 sigma" is oversold.** Realistic tutoring gains are 0.3 to 0.8 standard deviations. Retrieval practice (about 0.5), spacing, and explaining in your own words (about 0.55) are the reliable levers.

## 2. What the roundtable settled

| Question | Decision | Vote |
|---|---|---|
| Session length | 15 minutes, with a 3-minute version for bad days | GPT and Gemini 15, Grok 20 |
| What the home screen shows | One real decision you face. Topics and books sit behind it | All three |
| New ideas per session | One. Zero when reviews fill the time | All three |
| Recall target for scheduling | 90%, and new ideas pause if reviews outgrow the session | GPT and Grok 90, Gemini 85 |
| What you read for a new idea | The author's own short passage with its page, then a worked example from your world. No AI summary | All three (Gemini conceded) |
| Rebuilding reading stamina | One weekly deep read, 20 to 25 minutes, no tutor, one question going in, rebuild the argument from memory at the end | All three |
| Contrast and type | Near-black on warm off-white, well above 7:1. One reading face by default, others in Settings | All three |
| The idea map | The tutor drafts it and marks what it inferred. You write the links for today's idea | All three |
| Grading open answers | Up to three criteria fixed before you answer. Each one judged against your own words. You can overrule it | All three |
| Answering | Type or speak, Portuguese or English. The tutor writes, it does not talk | All three |
| Whole-book copies and the law | See section 4 | All three (Gemini withdrew its first reading) |

Two things the roundtable added that no first report had:

- **A decision journal** (GPT). Before you change spend, write what you expect and what would change your mind. Check it when the result arrives. This is how you tell good reasoning from a lucky campaign.
- **Two languages** (Gemini). The books are mostly in English, you think in Portuguese. Passages stay in the original language, you answer in either, the tutor grades the meaning.

Grok also pointed out that much of a marketing book is a contested rule of thumb. So the app scores "you used the author's claim correctly" separately from "what your account did".

## 3. How you choose topics and link books

A topic is a deck (screen 15).

1. **Start from a decision, not a subject.** "Write a sales page that converts cold traffic." The app asks this first, because a real decision gives each session a reason and gives the app a way to test you.
2. **Name the topic it belongs to.** For example "Copywriting". A topic is a deck: it holds the ideas and their cards. Several decisions can live under one topic.
3. **Link books from your library.** Any number. A book can serve several topics.
4. **Take the short check.** Eight questions, about six minutes. What you already know is skipped.
5. **Review the proposed map.** The tutor proposes 25 to 60 ideas per book, each tied to a page or timestamp. You accept, reject or merge them. Links it inferred are marked as inferred.
6. **Second and third books merge in.** Ideas that match an existing one attach to it as another source. Ideas that conflict are kept as a pair: "the books disagree". Those pairs become the most valuable drills.
7. **One new idea per session**, in prerequisite order. Everything else is recall and use.

## 4. Getting your books in

Everything is read on your Mac. The full text never leaves it.

| You have | What the app does |
|---|---|
| EPUB or PDF without a store lock | Reads it in a minute or two, keeps chapters and page anchors |
| A paper book | You photograph pages with your phone. They are read on the Mac. Pages with a shadow or a cut edge come back to you to fix |
| An audiobook file (MP3, M4B) | Transcribed on the Mac with timestamps, so every idea points to a moment you can replay |
| Kindle, Apple Books, Audible | The store locks these files. The app does not unlock them. Bring your exported highlights and notes, or use the paper or DRM-free edition |

Two things you should know before deciding how far to go:

- **What goes to the tutor model.** When you answer a question, the short passage behind it and your answer are sent to the Claude API. Nothing else. Settings shows exactly what was sent.
- **Whole-book copies are a legal grey area, and the choice is yours.** All three models agree on the facts. Removing a store lock is illegal in the US even on a book you paid for, so the app never does it. Brazil's copyright law (Lei 9.610, art. 46 II) covers a private copy of short excerpts, not a whole work. The US has no general right to copy a book you own into another format. A private scan that never leaves your Mac is very unlikely to bother anyone, but it is not a clear right. The app lets you bring in a whole book or only the chapters you need. This is not legal advice.

## 5. The tutor's rules

1. No answer before you have tried. "I don't know yet" leads to a hint, not to the answer.
2. Hints come one at a time, three at most. An answer that needed a hint comes back sooner.
3. The tutor points at holes in your explanation. It never rewrites it.
4. You read the author's words, with the page. The tutor adds a worked example from performance marketing only after your attempt.
5. No summary button, no chat-with-the-book box, no automatic flood of cards.
6. You say how sure you are before you see the result. The app tracks how often "certain" was right.
7. Every claim the tutor makes links to its passage, so you can check it.

## 6. Two modes: Review and Learn

**Review is Anki, inside the app.** It was modelled on the Anki installed on this Mac (version 2.1.65), screen by screen:

| Anki | Learning System | Screen |
|---|---|---|
| Deck list with New / Learn / Due counts | Same table, same three colours, sub-decks indented | 02 |
| Deck overview and Study Now | Same, plus the books linked to the deck | 03 |
| Card front, Show Answer, the three counts | Same. You may type or say your answer first | 04 |
| Again / Hard / Good / Easy with the next interval above each, keys 1 to 4 | Same. If you typed an answer, the tutor suggests a grade and you decide | 05 |
| Add: note type, deck, Front, Back, Tags | Same, plus Source and a Case type | 06 |
| Browse: sidebar filters and card table | Same: deck, state, due, interval, lapses | 07 |
| Stats: today, future due, calendar, card counts, answer buttons | Same five, nothing else | 08 |
| Deck options: daily limits, new cards, lapses, burying, advanced | Same, with FSRS as the scheduler | 09 |

Two things it does that your Anki does not: it imports your existing collection (2,990 cards in 4 decks), and it uses FSRS, which your Anki version predates.

**Learn is how cards get made.** One new idea a day, in three steps (screens 10 to 12):

1. **Predict.** One question before you read. A wrong guess is useful.
2. **Read.** The author's passage, with your guess beside it and where the two part ways.
3. **Explain.** The idea in your words with the book closed, then the tutor proposes at most three cards and you choose which to keep.

Those cards join the deck and Review takes over.

## 7. Knowing that you know it

Each card is New, Learning, Review or Suspended, exactly as in Anki. FSRS sets every interval from your own answers, aiming for 90% recall. Stats shows what you actually kept after 30 days against that target.

## 8. Design

- **White, black and three colours.** The page is white and the ink is near-black. The only colours are Anki's own: blue for new, red for learning, green for due, always beside the word.
- **Type.** IBM Plex Sans for everything in the interface. A serif (Literata) only for the author's own passages, so you can tell the book from the app at a glance.
- **Layout.** One column. Review and Learn hide the navigation.
- **Motion.** State changes only. No confetti, no streaks, no mascot.
- **Dark mode** exists for late evenings (screen 16). White is the default.

## 9. How it is built

A web app that runs on your Mac and opens in the browser. Nothing is hosted.

- Interface: React and TypeScript.
- Local server and storage: Node with SQLite. Books, passages, ideas, answers and the journal live in one folder you can back up.
- Scheduling: `ts-fsrs`.
- Tutor and grader: Claude (Opus 5.5), through the Claude Code login on this Mac, or the API if `ANTHROPIC_API_KEY` is set. The grading criteria are fixed when the passage is picked, before you answer.
- Reading books in: EPUB and PDF parsers, on-device OCR for photos, on-device speech-to-text for audiobooks and for your spoken answers.
- Needs: Claude Code signed in on this Mac, or an Anthropic API key.

## 10. Roadmap

**Phase 0. Research and design.** Done: three-model research, roundtable, Anki study, 16 screens.

**Phase 1. Review.** Done. Decks, cards, the review screen with the four grades, FSRS, Add, Browse, Stats, deck options, and import of your Anki collection.

**Phase 1b. Learn.** Done. Library with EPUB, PDF and text files (store-locked files are refused, never unlocked), decks with a goal and linked books, the predict, read, explain flow that produces cards, and a tutor-suggested grade when you type an answer in review. Not yet: the eight-question check of what you already know when a deck is created.

**Phase 1c. Starting a book.** Done as a first version, following a five-model roundtable (GPT, Grok, Gemini, DeepSeek, Kimi). Two purposes: to use at work, or to know. You name the work or write your questions, answer cold with Guess or Sure, then see only the author's contents and thesis sentence, pick a first chapter, read one passage and commit. It leaves a grid per book: one row per decision or question, filled with your first answer, the author's passage, your closed-book explanation and what you changed or told. No AI summary is ever shown. Not yet: a timeline for biographies and histories, picture cards, the chapter reading mode.

**Phase 2. Paper and audio.** Phone photos to the Mac, on-device reading with the correction view, audiobook transcription with timestamps, spoken answers.

**Phase 3. Several books.** Merging ideas across books, drills on where books disagree, the weekly deep read, the decision journal.

**Phase 4. Four-week pilot on one deck.** It works if:

- at day 30, at least 70% of the ideas marked solid still pass a fresh case with no hints;
- you did at least 5 sessions a week;
- you logged at least one real decision a week, with its prediction;
- you overruled the grader on fewer than 1 answer in 10, after the first week.

**Later.** Refit the schedule to your own memory after about 500 reviews, reminders, export.

## 11. What I am least sure about

- **Grading business judgment.** The tutor trials were in maths and physics, where answers are right or wrong. Your overrules in the pilot are how the grader gets tuned.
- **Whether short sessions repair long reading.** Nobody has evidence either way. The weekly deep read is the hedge.
- **FSRS on ideas.** It was fitted on fact cards. It will time recall well. Whether you can use an idea is measured by the new cases, not by the schedule.

## 12. Notes on the mock-ups

- The example deck is Copywriting, with real book titles. Card wording is illustrative. The passage on screen 11 is the opening of chapter 2 of Hopkins's *Scientific Advertising* (public domain).
- The three decks marked "from Anki" and their counts are the ones in your Anki collection.
- The interface is in English with one answer shown in Portuguese. It can ship in Portuguese instead.

# ADR-0011: spaced review is the central idea, and learning styles become a preference

- **Status:** Accepted (recorded on 2026-12-31)

## Context

The product adapted lessons to the learner's VARK style and presented that as a way to learn better. The evidence does not support it: a review published by the Association for Psychological Science found "no adequate evidence base to justify incorporating learning-styles assessments into general educational practice" ([Pashler et al., 2008](https://pubmed.ncbi.nlm.nih.gov/26162104/)).

Two other practices do have support: recalling an answer instead of rereading it, and spreading the attempts over time ([overview with effect sizes](https://pmc.ncbi.nlm.nih.gov/articles/PMC10950551/); it warns that the results vary a lot between studies). The app already had the questions. It asked each one once and never again.

## Decision

1. **The questions of a passed quiz come back for review**, on the day the learner is about to forget them. The dashboard opens with what is due.
2. **FSRS-6 decides the day**, through `ts-fsrs`. It is the open algorithm Anki offers, and it models each memory instead of following a fixed table. Remembering a question four times in a row gives waits of 3, 14, 57 and 196 days.
3. **VARK stays as a presentation preference.** Nobody loses anything: saved answers still shape new modules. The texts no longer promise better learning, and the result page says why.

## Choices inside it

- **Only passed modules, and then the answer is shown.** The quiz hides the answers that were missed, so that nobody can collect the key and claim a certificate. A review without the right answer would teach nothing. Passing settles the on-chain record, so from then on there is nothing left to protect.
- **No row until the first review.** The first due date is one day after the pass, computed in the query. Passing a quiz writes nothing new, so there is no second write to keep in step, and modules passed before this feature are included without a backfill.
- **Days, not minutes.** The short learning steps of flashcard apps are off. A missed question comes back the next day.
- **Right or wrong, no self-rating.** The server grades, as in the quiz. The options change places on every review, so that the position is not what gets remembered.
- **Two tabs, one review.** The write applies only if the card has not changed since it was read.

## Consequences

- With four options, one guess in four is right and is scheduled as remembered. A free-text answer would fix that and needs grading by AI, which costs money.
- FSRS runs on its default parameters, which come from other people's reviews. Fitting them to our learners needs a history of reviews, which is not stored yet.
- Undo: `DROP TABLE review_cards;` loses the schedules and nothing else.
- Guest mode schedules in the browser with the same algorithm, and offers the first review at once, because a guest session ends with the tab.

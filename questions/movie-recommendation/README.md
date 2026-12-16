# Personalized Movie Recommendation

**Medium · 60 minutes · Debug · Recommender Systems, Ranking, Debugging, Data Isolation**

A streaming service has shipped a first version of its "because you watched" shelf.
The ranking is supposed to be reproducible: the same catalog, ratings, and watch
history must always produce the same shelf. Support keeps reporting that the shelf
shows films people already finished, boosts genres they disliked, and changes
order between deploys. Your job is to repair the engine without changing its
public API.

## What you are building

`RecommendationEngine` ranks unwatched movies for one user from four inputs:
genre preference learned from high personal ratings, community rating quality,
recency, and a small popularity prior.

The dataset is injected once. The engine never mutates it and never reads a clock
other than the injected `now`. `recommend` returns a ranked page; `explain` returns
the score breakdown for a single movie so the shelf can be debugged.

### Symptoms

- Movies the user already watched or rated still appear in the shelf.
- A movie whose community rating is exactly the configured minimum is skipped.
- A genre the user rated poorly is boosted as if it were a favorite.
- Results with equal scores come back in dataset order and move when the catalog
  is reordered.
- A user with no ratings receives an empty shelf instead of popular, well-rated
  titles.
- Editing a returned result changes the next call's output.
- `limit: 0` silently returns an empty shelf instead of rejecting the request.

## Public API

```ts
export interface Movie {
  id: string;
  title: string;
  genres: string[];
  year: number;
  /** Community rating on a 0–10 scale. */
  rating: number;
  /** Popularity prior on a 0–1 scale. */
  popularity: number;
}

export interface User {
  id: string;
}

export interface Rating {
  userId: string;
  movieId: string;
  /** Personal rating on a 1–5 scale. */
  score: number;
}

export interface WatchHistoryEntry {
  userId: string;
  movieId: string;
  watchedAt: number;
}

export interface RecommendationDataset {
  movies: Movie[];
  users: User[];
  ratings: Rating[];
  watchHistory: WatchHistoryEntry[];
}

export interface RecommendationOptions {
  limit?: number; // default 10
  now?: () => number; // default Date.now
  minimumCommunityRating?: number; // default 6.5, inclusive
  highRatingThreshold?: number; // default 4, inclusive
}

export interface Recommendation {
  movieId: string;
  title: string;
  score: number;
  matchedGenres: string[];
}

export interface RecommendationExplanation {
  movieId: string;
  score: number;
  genreAffinity: number;
  ratingQuality: number;
  recency: number;
  popularity: number;
  matchedGenres: string[];
}

export class RecommendationEngine {
  constructor(dataset: RecommendationDataset, options?: RecommendationOptions);
  recommend(userId: string, options?: { limit?: number }): Recommendation[];
  explain(userId: string, movieId: string): RecommendationExplanation;
}
```

## Requirements

### Candidate selection

- A candidate must satisfy all of the following:
  - the user has not watched it (any entry in `watchHistory` for that user),
  - the user has not rated it,
  - `movie.rating >= minimumCommunityRating` (inclusive).
- Ratings and history entries that reference unknown users or movies are ignored.
- Candidates are ranked with the score below and then sliced to `limit`.

### Scoring

- `highRatings` are the user's ratings with `score >= highRatingThreshold`.
- `genreAffinity` is the number of high-rated movies that share at least one genre
  with the candidate, divided by the total number of high ratings. It is `0` when
  the user has no high ratings.
- `matchedGenres` is the sorted, de-duplicated list of the candidate's genres that
  appear in at least one high-rated movie. Sort with JavaScript's default string
  order (code units).
- `ratingQuality = movie.rating / 10`.
- `recency = clamp(1 - (currentYear - movie.year) / 20, 0, 1)`, where
  `currentYear` is the UTC year of `now()`.
- `popularity = movie.popularity`.
- `score = 0.5 * genreAffinity + 0.25 * ratingQuality + 0.15 * recency +
  0.1 * popularity`.
- Round every component and the final score to four decimal places
  (`Math.round(value * 10000) / 10000`). Components are rounded before the final
  score is computed.

### Ranking and limits

- Sort by `score` descending, then by `movieId` ascending using code-unit string
  comparison. The order must not depend on the order of `dataset.movies`.
- `limit` defaults to `10` and must be an integer from `1` to `50`. Anything else
  throws `RangeError`.
- `recommend` returns a new array of new objects on every call. Mutating the array,
  a result object, or `matchedGenres` must not affect later calls.

### Explanations and errors

- `explain` computes the same breakdown for any known movie, including a movie that
  is watched, rated, or below the community threshold. Candidate filters are not
  applied by `explain`.
- An unknown `userId` throws `Error` with a message matching `/unknown user/i`.
- An unknown `movieId` throws `Error` with a message matching `/unknown movie/i`.
- The dataset is assumed well-formed. Duplicate movie ids are rejected with
  `RangeError`; duplicate user ids are rejected with `RangeError`.

## Examples

With `minimumCommunityRating: 7`, `highRatingThreshold: 4`, and a UTC year of 2026:

- The user gave `5` to an Action/Thriller movie and `4` to a Comedy.
- Candidate `mv-04` has genres `["Sci-Fi", "Action"]`, year `2025`, community
  rating `8.8`, popularity `0.8`.
- `genreAffinity = 0.5` (one of two high ratings shares Action),
  `ratingQuality = 0.88`, `recency = 0.95`, `popularity = 0.8`.
- `score = 0.5 * 0.5 + 0.25 * 0.88 + 0.15 * 0.95 + 0.1 * 0.8 = 0.6925`.
- `matchedGenres = ["Action"]`.

```ts
const engine = new RecommendationEngine(dataset, {
  now: () => Date.UTC(2026, 0, 1),
  minimumCommunityRating: 7,
  highRatingThreshold: 4,
});

engine.recommend("u1", { limit: 2 });
// [ { movieId: "mv-04", title: "Deep Space", score: 0.6925, matchedGenres: ["Action"] }, ... ]

engine.explain("u1", "mv-04");
// { movieId: "mv-04", score: 0.6925, genreAffinity: 0.5, ratingQuality: 0.88,
//   recency: 0.95, popularity: 0.8, matchedGenres: ["Action"] }
```

A user with no ratings has `genreAffinity = 0` for every candidate and is ranked
by rating quality, recency, and popularity.

## Constraints

- Pure in-memory TypeScript. No database, filesystem, network, or external service.
- No new dependencies and no randomness.
- Use only the injected clock; never call `Date.now()` directly in the engine.
- Keep the exported API exactly as specified; tests import it directly.

## Running the tests

```bash
mc test movie-recommendation
```

Reference solution: `mc test movie-recommendation --solution`.

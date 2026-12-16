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
  /** Maximum number of results. Defaults to 10. */
  limit?: number;
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Inclusive minimum community rating for a candidate. Defaults to 6.5. */
  minimumCommunityRating?: number;
  /** Personal ratings at or above this value count as positive. Defaults to 4. */
  highRatingThreshold?: number;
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

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const RECENCY_SPAN_YEARS = 20;
const WEIGHTS = {
  genreAffinity: 0.5,
  ratingQuality: 0.25,
  recency: 0.15,
  popularity: 0.1,
};

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function compareRecommendations(left: Recommendation, right: Recommendation): number {
  if (left.score !== right.score) {
    return right.score - left.score;
  }
  if (left.movieId < right.movieId) return -1;
  if (left.movieId > right.movieId) return 1;
  return 0;
}

export class RecommendationEngine {
  private readonly movies: Movie[];
  private readonly moviesById = new Map<string, Movie>();
  private readonly users = new Map<string, User>();
  private readonly ratingsByUser = new Map<string, Rating[]>();
  private readonly watchedByUser = new Map<string, Set<string>>();
  private readonly now: () => number;
  private readonly minimumCommunityRating: number;
  private readonly highRatingThreshold: number;

  constructor(dataset: RecommendationDataset, options: RecommendationOptions = {}) {
    this.movies = dataset.movies;
    this.now = options.now ?? (() => Date.now());
    this.minimumCommunityRating = options.minimumCommunityRating ?? 6.5;
    this.highRatingThreshold = options.highRatingThreshold ?? 4;

    if (options.now !== undefined && typeof options.now !== "function") {
      throw new TypeError("options.now must be a function");
    }
    if (
      !Number.isFinite(this.minimumCommunityRating) ||
      this.minimumCommunityRating < 0 ||
      this.minimumCommunityRating > 10
    ) {
      throw new RangeError("minimumCommunityRating must be between 0 and 10");
    }
    if (
      !Number.isFinite(this.highRatingThreshold) ||
      this.highRatingThreshold < 1 ||
      this.highRatingThreshold > 5
    ) {
      throw new RangeError("highRatingThreshold must be between 1 and 5");
    }

    for (const movie of dataset.movies) {
      if (this.moviesById.has(movie.id)) {
        throw new RangeError(`duplicate movie id: ${movie.id}`);
      }
      this.moviesById.set(movie.id, movie);
    }
    for (const user of dataset.users) {
      if (this.users.has(user.id)) {
        throw new RangeError(`duplicate user id: ${user.id}`);
      }
      this.users.set(user.id, user);
    }
    for (const rating of dataset.ratings) {
      if (!this.moviesById.has(rating.movieId) || !this.users.has(rating.userId)) {
        continue;
      }
      const existing = this.ratingsByUser.get(rating.userId);
      if (existing) {
        existing.push(rating);
      } else {
        this.ratingsByUser.set(rating.userId, [rating]);
      }
    }
    for (const entry of dataset.watchHistory) {
      if (!this.moviesById.has(entry.movieId) || !this.users.has(entry.userId)) {
        continue;
      }
      const existing = this.watchedByUser.get(entry.userId);
      if (existing) {
        existing.add(entry.movieId);
      } else {
        this.watchedByUser.set(entry.userId, new Set([entry.movieId]));
      }
    }
  }

  recommend(userId: string, options: { limit?: number } = {}): Recommendation[] {
    const user = this.users.get(userId);
    if (!user) {
      throw new Error(`unknown user: ${userId}`);
    }

    const limit = options.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new RangeError(`limit must be an integer between 1 and ${MAX_LIMIT}`);
    }

    const ratings = this.ratingsByUser.get(userId) ?? [];
    const ratedIds = new Set(ratings.map((rating) => rating.movieId));
    const watched = this.watchedByUser.get(userId) ?? new Set<string>();
    const currentYear = new Date(this.now()).getUTCFullYear();

    return this.movies
      .filter(
        (movie) =>
          !ratedIds.has(movie.id) &&
          !watched.has(movie.id) &&
          movie.rating >= this.minimumCommunityRating,
      )
      .map((movie) => this.rank(userId, movie, currentYear))
      .sort(compareRecommendations)
      .slice(0, limit);
  }

  explain(userId: string, movieId: string): RecommendationExplanation {
    if (!this.users.has(userId)) {
      throw new Error(`unknown user: ${userId}`);
    }
    const movie = this.moviesById.get(movieId);
    if (!movie) {
      throw new Error(`unknown movie: ${movieId}`);
    }
    const currentYear = new Date(this.now()).getUTCFullYear();
    return this.explainMovie(userId, movie, currentYear);
  }

  private rank(userId: string, movie: Movie, currentYear: number): Recommendation {
    const explanation = this.explainMovie(userId, movie, currentYear);
    return {
      movieId: movie.id,
      title: movie.title,
      score: explanation.score,
      matchedGenres: [...explanation.matchedGenres],
    };
  }

  private explainMovie(
    userId: string,
    movie: Movie,
    currentYear: number,
  ): RecommendationExplanation {
    const ratings = this.ratingsByUser.get(userId) ?? [];
    const positiveRatings = ratings.filter(
      (rating) => rating.score >= this.highRatingThreshold,
    );

    const matchedGenres = new Set<string>();
    let sharedCount = 0;
    for (const rating of positiveRatings) {
      const ratedMovie = this.moviesById.get(rating.movieId);
      if (!ratedMovie) continue;
      const sharesGenre = ratedMovie.genres.some((genre) => movie.genres.includes(genre));
      if (!sharesGenre) continue;
      sharedCount += 1;
      for (const genre of ratedMovie.genres) {
        if (movie.genres.includes(genre)) {
          matchedGenres.add(genre);
        }
      }
    }

    const genreAffinity =
      positiveRatings.length === 0 ? 0 : round4(sharedCount / positiveRatings.length);
    const ratingQuality = round4(movie.rating / 10);
    const recency = round4(
      clamp01(1 - (currentYear - movie.year) / RECENCY_SPAN_YEARS),
    );
    const popularity = round4(movie.popularity);
    const score = round4(
      WEIGHTS.genreAffinity * genreAffinity +
        WEIGHTS.ratingQuality * ratingQuality +
        WEIGHTS.recency * recency +
        WEIGHTS.popularity * popularity,
    );

    return {
      movieId: movie.id,
      score,
      genreAffinity,
      ratingQuality,
      recency,
      popularity,
      matchedGenres: [...matchedGenres].sort(),
    };
  }
}

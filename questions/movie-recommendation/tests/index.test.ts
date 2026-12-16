import { describe, expect, it } from "vitest";
import {
  RecommendationEngine,
  type RecommendationDataset,
  type RecommendationOptions,
} from "../src/index.js";

const CURRENT_YEAR = Date.UTC(2026, 0, 1);

function buildDataset(): RecommendationDataset {
  return {
    movies: [
      {
        id: "mv-10",
        title: "Twin B",
        genres: ["Comedy"],
        year: 2020,
        rating: 7.5,
        popularity: 0.5,
      },
      {
        id: "mv-09",
        title: "Twin A",
        genres: ["Comedy"],
        year: 2020,
        rating: 7.5,
        popularity: 0.5,
      },
      {
        id: "mv-04",
        title: "Deep Space",
        genres: ["Sci-Fi", "Action"],
        year: 2025,
        rating: 8.8,
        popularity: 0.8,
      },
      {
        id: "mv-01",
        title: "Sunrise Heist",
        genres: ["Action", "Thriller"],
        year: 2024,
        rating: 8.2,
        popularity: 0.9,
      },
      {
        id: "mv-08",
        title: "Watched Gem",
        genres: ["Action"],
        year: 2024,
        rating: 9.0,
        popularity: 0.6,
      },
      {
        id: "mv-06",
        title: "Threshold",
        genres: ["Drama"],
        year: 2015,
        rating: 7.0,
        popularity: 0.5,
      },
      {
        id: "mv-05",
        title: "Old Horror",
        genres: ["Horror"],
        year: 2001,
        rating: 7.1,
        popularity: 0.3,
      },
      {
        id: "mv-02",
        title: "Quiet Garden",
        genres: ["Drama"],
        year: 2019,
        rating: 7.4,
        popularity: 0.4,
      },
      {
        id: "mv-07",
        title: "Low Rated",
        genres: ["Comedy"],
        year: 2023,
        rating: 5.5,
        popularity: 0.95,
      },
      {
        id: "mv-03",
        title: "Laugh Track",
        genres: ["Comedy"],
        year: 2022,
        rating: 6.8,
        popularity: 0.7,
      },
    ],
    users: [{ id: "u1" }, { id: "u2" }],
    ratings: [
      { userId: "u1", movieId: "mv-01", score: 5 },
      { userId: "u1", movieId: "mv-03", score: 4 },
      { userId: "u1", movieId: "mv-05", score: 1 },
      { userId: "u1", movieId: "mv-02", score: 3 },
    ],
    watchHistory: [
      { userId: "u1", movieId: "mv-08", watchedAt: Date.UTC(2025, 0, 2) },
      { userId: "u2", movieId: "mv-01", watchedAt: Date.UTC(2025, 0, 3) },
    ],
  };
}

function createEngine(
  dataset: RecommendationDataset = buildDataset(),
  options: RecommendationOptions = {},
): RecommendationEngine {
  return new RecommendationEngine(dataset, {
    now: () => CURRENT_YEAR,
    minimumCommunityRating: 7.0,
    highRatingThreshold: 4,
    ...options,
  });
}

describe("RecommendationEngine — ranking", () => {
  it("ranks eligible movies by the documented weighted score", () => {
    const engine = createEngine();
    const results = engine.recommend("u1");

    expect(results.map((result) => [result.movieId, result.score])).toEqual([
      ["mv-04", 0.6925],
      ["mv-09", 0.5925],
      ["mv-10", 0.5925],
      ["mv-06", 0.2925],
    ]);
    expect(results[0]).toMatchObject({
      movieId: "mv-04",
      title: "Deep Space",
      matchedGenres: ["Action"],
    });
  });

  it("excludes movies the user has already watched", () => {
    const engine = createEngine();
    const ids = engine.recommend("u1").map((result) => result.movieId);

    expect(ids).not.toContain("mv-08");
  });

  it("excludes movies the user has already rated", () => {
    const engine = createEngine();
    const ids = engine.recommend("u1").map((result) => result.movieId);

    for (const ratedId of ["mv-01", "mv-02", "mv-03", "mv-05"]) {
      expect(ids).not.toContain(ratedId);
    }
  });

  it("includes a movie exactly at the minimum community rating", () => {
    const engine = createEngine();
    const ids = engine.recommend("u1").map((result) => result.movieId);

    expect(ids).toContain("mv-06");
    expect(ids).not.toContain("mv-07");
  });

  it("breaks equal scores by ascending movie id", () => {
    const engine = createEngine();
    const ids = engine.recommend("u1").map((result) => result.movieId);

    expect(ids.indexOf("mv-09")).toBeLessThan(ids.indexOf("mv-10"));
  });

  it("returns only the requested number of results", () => {
    const engine = createEngine();
    const results = engine.recommend("u1", { limit: 2 });

    expect(results.map((result) => result.movieId)).toEqual(["mv-04", "mv-09"]);
  });

  it("rejects limits outside 1 to 50", () => {
    const engine = createEngine();

    for (const limit of [0, -1, 1.5, 51]) {
      expect(() => engine.recommend("u1", { limit }), `limit ${limit}`).toThrow(RangeError);
    }
  });
});

describe("RecommendationEngine — genre preference", () => {
  it("ignores personal ratings below the high-rating threshold", () => {
    const engine = createEngine();
    const explanation = engine.explain("u1", "mv-06");

    expect(explanation.genreAffinity).toBe(0);
    expect(explanation.matchedGenres).toEqual([]);
  });

  it("scores affinity from the fraction of high ratings sharing a genre", () => {
    const engine = createEngine();
    const explanation = engine.explain("u1", "mv-04");

    expect(explanation).toEqual({
      movieId: "mv-04",
      score: 0.6925,
      genreAffinity: 0.5,
      ratingQuality: 0.88,
      recency: 0.95,
      popularity: 0.8,
      matchedGenres: ["Action"],
    });
  });

  it("honors a custom high-rating threshold", () => {
    const engine = createEngine(buildDataset(), { highRatingThreshold: 5 });
    const explanation = engine.explain("u1", "mv-04");

    expect(explanation.genreAffinity).toBe(1);
    expect(explanation.matchedGenres).toEqual(["Action"]);
  });
});

describe("RecommendationEngine — cold start and explanations", () => {
  it("ranks eligible movies for a user with no ratings", () => {
    const engine = createEngine();
    const results = engine.recommend("u2");

    expect(results.map((result) => [result.movieId, result.score])).toEqual([
      ["mv-04", 0.4425],
      ["mv-08", 0.42],
      ["mv-09", 0.3425],
      ["mv-10", 0.3425],
      ["mv-02", 0.3225],
      ["mv-06", 0.2925],
      ["mv-05", 0.2075],
    ]);
    expect(results.every((result) => Number.isFinite(result.score))).toBe(true);
  });

  it("reports zero affinity for a cold-start user", () => {
    const engine = createEngine();

    expect(engine.explain("u2", "mv-04")).toMatchObject({
      genreAffinity: 0,
      matchedGenres: [],
    });
  });

  it("throws for an unknown user or movie", () => {
    const engine = createEngine();

    expect(() => engine.recommend("ghost")).toThrow(/unknown user/i);
    expect(() => engine.explain("u1", "mv-404")).toThrow(/unknown movie/i);
  });
});

describe("RecommendationEngine — isolation and determinism", () => {
  it("does not expose internal state through returned results", () => {
    const engine = createEngine();
    const first = engine.recommend("u1");
    const snapshot = JSON.stringify(first);

    first[0].title = "Mutated";
    first[0].matchedGenres.push("Western");
    first.pop();

    expect(JSON.stringify(engine.recommend("u1"))).toBe(snapshot);
  });

  it("produces the same ranking regardless of dataset order", () => {
    const dataset = buildDataset();
    const shuffled = { ...dataset, movies: [...dataset.movies].reverse() };

    const forward = createEngine(dataset).recommend("u1");
    const backward = createEngine(shuffled).recommend("u1");

    expect(backward).toEqual(forward);
  });
});

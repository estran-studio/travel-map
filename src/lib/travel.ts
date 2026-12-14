import type { LngLatBoundsLike } from 'maplibre-gl';
import { getFullPath, getTravelIndexUrl } from './pathUtils';
import type { Itinerary, Photo, Travel } from './types/travel-dataset';
import type { TravelIndex } from './types/travel-index';

/** One color per itinerary, shared by the map routes and the journal. */
export const chapterColors = [
	'#ef476f',
	'#118ab2',
	'#f4a261',
	'#8338ec',
	'#06a77d',
	'#e76f51',
	'#3a86ff',
	'#c9184a',
	'#2a9d8f',
	'#9d4edd',
	'#d97706',
	'#0284c7'
];

export interface PhotoRef {
	photo: Photo;
	/** Position in the chronological list of every photo of the travel. */
	index: number;
	chapter: number;
	day: Day;
}

export interface Day {
	/** Position in `Story.days`. */
	index: number;
	/** `YYYY-MM-DD` of the photos' wall-clock date. */
	key: string;
	chapter: number;
	photos: PhotoRef[];
	bounds: LngLatBoundsLike;
}

export interface Chapter {
	index: number;
	itinerary: Itinerary;
	/** Year the itinerary started, used to group and filter chapters. */
	year: number;
	color: string;
	days: Day[];
	photoCount: number;
}

export interface Story {
	travel: Travel;
	chapters: Chapter[];
	days: Day[];
	photos: PhotoRef[];
	bounds: LngLatBoundsLike;
	startDate: string;
	endDate?: string;
}

type LngLat = [number, number];

export async function loadTravel(id: string): Promise<Travel> {
	const indexResponse = await fetch(getTravelIndexUrl());
	if (!indexResponse.ok) {
		throw new Error(`Failed to load travel index: ${indexResponse.statusText}`);
	}
	const index: TravelIndex = await indexResponse.json();
	const entry = index.travels.find((t) => t.id === id);
	if (!entry) throw new Error(`Travel with ID "${id}" not found`);

	const travelResponse = await fetch(getFullPath(entry.file));
	if (!travelResponse.ok) {
		throw new Error(`Failed to load travel data: ${travelResponse.statusText}`);
	}
	const travel = await travelResponse.json();

	// Split format: `itineraries` lists ids stored next to the travel file as `<id>/<id>.json`.
	if (typeof travel.itineraries?.[0] === 'string') {
		const baseDir = entry.file.substring(0, entry.file.lastIndexOf('/') + 1);
		const itineraries = await Promise.all(
			travel.itineraries.map(async (itineraryId: string) => {
				const response = await fetch(getFullPath(`${baseDir}${itineraryId}/${itineraryId}.json`));
				if (!response.ok) {
					console.warn(`Could not load itinerary: ${itineraryId}`);
					return null;
				}
				return response.json();
			})
		);
		travel.itineraries = itineraries.filter(Boolean);
	}

	return travel;
}

export function routeCoordinates(itinerary: Itinerary): LngLat[] {
	const { route } = itinerary;
	if (route?.path?.length) return route.path.map((p) => [p.longitude, p.latitude]);
	if (route?.start && route?.end) {
		return [
			[route.start.longitude, route.start.latitude],
			[route.end.longitude, route.end.latitude]
		];
	}
	return [];
}

const EARTH_RADIUS_KM = 6371;
/** A hop longer than this between two consecutive route points is a gap, not a road. */
const ROUTE_GAP_KM = 500;

function distanceKm([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
	const rad = Math.PI / 180;
	const a =
		Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
		Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
	return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

/** The route cut wherever two consecutive points are too far apart; lone points are dropped. */
export function routeSegments(itinerary: Itinerary): LngLat[][] {
	const segments: LngLat[][] = [];
	let current: LngLat[] = [];
	for (const point of routeCoordinates(itinerary)) {
		const last = current.at(-1);
		if (last && distanceKm(last, point) > ROUTE_GAP_KM) {
			if (current.length > 1) segments.push(current);
			current = [];
		}
		current.push(point);
	}
	if (current.length > 1) segments.push(current);
	return segments;
}

function boundsOf(points: LngLat[]): LngLatBoundsLike {
	let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const [lng, lat] of points) {
		w = Math.min(w, lng);
		e = Math.max(e, lng);
		s = Math.min(s, lat);
		n = Math.max(n, lat);
	}
	return [
		[w, s],
		[e, n]
	];
}

const lngLat = (photo: Photo): LngLat => [photo.position.longitude, photo.position.latitude];

const startYear = (itinerary: Itinerary) => new Date(itinerary.startDate).getUTCFullYear();

/** Distinct start years of the travel's itineraries, ascending. */
export function travelYears(travel: Travel): number[] {
	return [...new Set(travel.itineraries.map(startYear))].sort((a, b) => a - b);
}

/**
 * Flattens a travel into chapters (itineraries) → days → photos, in chronological order.
 * With `year`, only itineraries started that year are kept; colors stay tied to the itinerary.
 */
export function buildStory(travel: Travel, year: number | null = null): Story {
	const photos: PhotoRef[] = [];
	const days: Day[] = [];
	const chapters: Chapter[] = [];
	const allPoints: LngLat[] = [];

	travel.itineraries.forEach((itinerary, position) => {
		if (year !== null && startYear(itinerary) !== year) return;
		const chapter = chapters.length;
		const list = [
			...(itinerary.photoClusters ?? []).flatMap((cluster) => cluster.photos),
			...(itinerary.independentPhotos ?? [])
		]
			.filter((photo) => photo.position)
			.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

		const chapterDays: Day[] = [];
		for (const photo of list) {
			const key = photo.date.slice(0, 10);
			let day = chapterDays.at(-1);
			if (day?.key !== key) {
				day = { index: days.length, key, chapter, photos: [], bounds: [0, 0, 0, 0] };
				chapterDays.push(day);
				days.push(day);
			}
			const ref: PhotoRef = { photo, index: photos.length, chapter, day };
			day.photos.push(ref);
			photos.push(ref);
		}
		for (const day of chapterDays) {
			day.bounds = boundsOf(day.photos.map((ref) => lngLat(ref.photo)));
		}

		allPoints.push(...routeCoordinates(itinerary), ...list.map(lngLat));
		chapters.push({
			index: chapter,
			itinerary,
			year: startYear(itinerary),
			color: chapterColors[position % chapterColors.length],
			days: chapterDays,
			photoCount: list.length
		});
	});

	return {
		travel,
		chapters,
		days,
		photos,
		bounds: boundsOf(allPoints),
		startDate: chapters[0]?.itinerary.startDate ?? travel.startDate,
		endDate: chapters.at(-1)?.itinerary.endDate ?? travel.endDate
	};
}

// Photo timestamps are the camera's wall-clock time stored with a `Z` suffix, so they are
// formatted in UTC to show the time the picture was actually taken.
const asTaken = { timeZone: 'UTC' } as const;

export function formatDay(key: string): string {
	return new Date(`${key}T00:00:00Z`).toLocaleDateString(undefined, {
		...asTaken,
		weekday: 'short',
		day: 'numeric',
		month: 'short'
	});
}

export function formatTime(iso: string): string {
	return new Date(iso).toLocaleTimeString(undefined, {
		...asTaken,
		hour: '2-digit',
		minute: '2-digit'
	});
}

export function formatRange(startIso: string, endIso?: string): string {
	const start = new Date(startIso);
	const end = endIso ? new Date(endIso) : start;
	const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
	const startLabel = start.toLocaleDateString(undefined, {
		...asTaken,
		day: 'numeric',
		month: 'short',
		year: sameYear ? undefined : 'numeric'
	});
	const endLabel = end.toLocaleDateString(undefined, {
		...asTaken,
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	});
	return startLabel === endLabel ? endLabel : `${startLabel} – ${endLabel}`;
}

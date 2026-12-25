import type { ListDate } from '../list/anilist-list';

import { listDate, type DemoMedia } from './demo-list';

/** The summaries of the demo's anime (B1.2), made up like the anime, by title. With AniList's own `<br>` and `<i>`. */
const SUMMARIES: Readonly<Record<string, string>> = {
  'Lantern Harbor':
    'Every ship that reaches Lantern Harbor has lost something on the way. Mio, who lights the lamps of the pier, can hear what it was.<br>\n<br>\nWhen a ship comes in with nobody on board and every lamp still burning, she leaves the harbor for the first time, with a captain who has no memory and a cat who has too much of it. Behind them the lamps go out one by one.',
  'Lantern Harbor: The Long Tide':
    'The sea has gone out and has not come back. A year after her first journey, Mio walks across the dry bay to find who is holding the tide, and why the lost ships are lying in a circle.<br>\n<br>\nSecond season of <i>Lantern Harbor</i>.',
  'Lantern Harbor: Recollections':
    'The story of the first season as the cat remembers it, which is not quite how it happened.',
  'Lantern Harbor: Harbor Lights': 'Two quiet days in the harbor, between one ship and the next.',
  'Paper Satellites':
    'Four students fold a satellite out of paper and coat it with something they should not have found. It works.<br>\n<br>\nNow it answers their questions about tomorrow, but only the ones they are afraid to ask. Each answer costs the paper one fold, and there are only so many folds left.',
  'Paper Satellites: Second Orbit':
    'The satellite came down in the sea two years ago. This spring it starts to send again, from much higher than before, and it asks the questions itself.',
  'Moss Kingdom Couriers':
    'In a forest where nothing may be written down, letters are learned by heart and carried on foot. Pim has the worst memory of all the couriers and the longest road.<br>\n<br>\nHis first letter is for the queen under the moss. He has forgotten only one word of it, and he is quite sure it was not an important one.',
  'Midnight Ramen Detectives':
    'The stall opens at midnight and closes when the case does. A cook who cannot smell and a detective who cannot sleep solve the small crimes of one street, one bowl at a time.',
  'Clockwork Orchard':
    'The trees of the orchard are wound up every spring, and every autumn they drop fruit of brass. This year one tree starts by itself, and what it grows is alive.<br>\n<br>\nThe last clockmaker of the valley has until the first snow to learn who wound it, and whether it can be stopped without breaking it.',
  'The Last Tram to Hoshimi':
    'On the last night of the line, a driver finds nine passengers who all want to get off at a stop that was closed forty years ago.',
  'Tidal String Quartet':
    'Four players who cannot stand each other share a house by the sea, because it is the only one where the neighbours do not complain. The tide does.',
  'Iron Petal Academy':
    'The school teaches its pupils to steer machines as tall as towers. Rin came to learn how to repair them, and is the only one who hears them ask to rest.',
  'Dungeon Bakery Daily':
    'Down on the ninth floor of the dungeon there is an oven that never goes cold. Somebody has to feed it.',
  'Skyline Botanist':
    'Nao looks after the gardens on the roofs of a city that never looks up. A year of rain, bees and lift repairs, and of the people who come up the stairs to be alone.',
  'Zero Gravity Postman':
    'Letters still travel by hand between the stations, because everything else can be read on the way. Three years of post, one bag and no floor.',
  'Snowfall Protocol':
    'It has snowed over the research town for eleven days, and the snow is not on any map of the weather. On the twelfth, everyone wakes up with the same note in their own handwriting: <i>do not let it stop</i>.<br>\n<br>\nInspector Sayo is the only one who did not write it.',
  'Foxfire Observatory':
    'An observatory in the mountains writes down stars that are not there yet. Its new assistant is a fox, and hides it badly.',
  'Umbrella Samurai': 'He swore never to draw a sword again. Nobody said anything about umbrellas.',
  'Island of Small Gods':
    'Every stone on the island has a god, and most of them are bored. A girl who missed the last boat has one summer to find work for them all.',
  'Neon Kite Club':
    'Flying kites is forbidden in the city, so the club meets at night and paints them with light. Its six members have one rule: nobody asks who cut the first string.',
  'Violet Engine': 'The fastest engine ever built runs on what its pilot would rather forget. There is not much left.',
  "The Cartographer's Daughter":
    'Her father drew a country that does not exist, and then walked into it. She has his map, his boots and a pencil.',
  'Thunder Mochi': 'Twelve minutes of thunder, rice and shouting in the loudest sweet shop of the north.',
  'Quiet Planet Radio':
    'One station, one listener, and four light years between them. The songs arrive late and the answers later.',
};

/** What AniList would answer for the page of a demo anime. A finished show had one episode a week. */
export function demoDetails(media: DemoMedia): object {
  const { year, month, day } = media.startDate;
  const end = new Date(year!, month! - 1, day! + (media.episodes - 1) * 7);
  const none: ListDate = { year: null, month: null, day: null };
  return {
    id: media.id,
    description: SUMMARIES[media.title.english] ?? null,
    endDate: media.status === 'FINISHED' ? listDate(end.getTime()) : none,
    studios: { nodes: [{ name: 'Demo Studio' }] },
  };
}

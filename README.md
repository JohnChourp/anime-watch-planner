# Anime Planner for AniList

A companion app for your AniList anime list on iOS and Android. It helps you keep the list up to date and
suggests what to watch next.

> **Status: in development, not released yet.** Sign-in, your list, the AniList search and the suggestions work on
> iOS and Android.

## Run it locally

Needs Node 22.22+, 24.15+ or 26+, Xcode for iOS and Android Studio for Android.

```bash
npm ci
npx playwright install chromium   # once per machine, for the e2e test
npm start              # in the browser
npm run lint && npm test
npm run build && npx cap sync
npx cap run ios        # or: npx cap run android
```

## What it does

- Sign in with your AniList account. Your list **stays on AniList**: the app reads it and writes your
  changes back there.
- Or try the demo first: a made-up list, with no account and nothing sent to AniList.
- Keep every anime in one of AniList's six states:
  - **Completed**: watched.
  - **Rewatching**: watching again.
  - **Watching**: watching now.
  - **Planning**: intend to watch.
  - **Dropped**: stopped and not coming back.
  - **Paused**: left for later.
- Titles that AniList marks as adult are not shown, in your list or in the search.
- Add an anime, and change its status, watched episodes and score. Each change is saved to AniList,
  and **Undo** takes the last one back for about five seconds.
- Tap a cover for the anime's own page: its summary, studio, genres, dates and place in the franchise.
- Swipe a card to the right for one more episode, or to the left for its status. There is a button for both too.
- Group seasons, movies and OVAs by franchise and show the right watch order.
- Sort each tab by title, last change, your score or air date, and show only some formats, what is airing now or one
  genre.
- Suggest what to watch next, with rules such as waiting about two years before a new season, so the
  whole franchise can be rewatched first, and personal deferrals.

## How it works

- **One codebase for iOS and Android:** Ionic + Angular + Capacitor.
- **AniList is the source of data.** The app calls the
  [AniList API](https://docs.anilist.co) from your device with your own sign-in. It keeps a local cache of
  your own list, refreshed when it is about a month old or when you ask; when you open the app it also asks
  for what changed since, at most every 15 minutes. It respects AniList's rate limits and never bulk-copies
  AniList's database.
- **Your extras stay on your phone:** deferrals, suggestion rules and preferences are kept on the device.
  There is no app server and no copy of your list anywhere else.
  See the [privacy policy](PRIVACY.md).
- **Built with care:** simplicity, good UI, good design and smooth animations.

## Credits

Anime data and cover images come from [AniList](https://anilist.co).

This is an unofficial, independent project. It is not affiliated with or endorsed by AniList.

## License

[MIT](LICENSE)

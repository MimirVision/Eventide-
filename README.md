# Eventide

A calendar where every day is a layer of water: full days ride high, open days lie flat. It is a web app that you add to your Home Screen, with two-way iCloud sync, shared calendars included, notifications that arrive while it is closed, and the same calendars and settings on your phone and your computer.

Everything is already built. You need [Node.js](https://nodejs.org) 22.19 or newer, a terminal opened in this folder, and iPhones with iOS 17.5 or newer.

## 1. Try it on this computer

```bash
npm start
```

Open http://localhost:8787. You can connect iCloud right there (step 3), before anything goes online.

## 2. Put it on your phones

Your phones need an `https` address; without one, signing in and working offline are not possible there. Cloudflare gives you one for free.

```bash
npm run deploy
```

The first time, it asks which Apple Accounts may sign in, then opens a browser to log in to Cloudflare (or make a free account). A new account is also asked for a name for its addresses. At the end it prints yours, something like `https://eventide.yourname.workers.dev`.

**Without a terminal:** if this folder is in a GitHub repository of yours, private or not, Cloudflare can take it from there. (More in [Cloudflare's documentation](https://developers.cloudflare.com/workers/ci-cd/builds/).)

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), make a new Worker from that repository. Name it `eventide` and leave the suggested commands as they are.
2. In the Worker's **Settings**, **Variables and Secrets**, add two of the type **Secret**: `SESSION_SECRET`, 32 or more random characters (a password generator is fine), and `ALLOWED_USERS`, the emails of the Apple Accounts that may sign in, separated by commas.

Without `ALLOWED_USERS`, anyone who finds the address can connect an Apple Account of their own there. They see nothing of yours, but they use your server.

Changes in the repository then go online by themselves.

On each iPhone:

1. Open that address in Safari.
2. Tap **Share**, then **Add to Home Screen**. On newer iPhones, Share is behind the **•••** button beside the address. If it offers **Open as Web App**, leave that on.
3. Open Eventide **from the Home Screen** and connect there. Safari and the Home Screen app do not share sign-ins.

## 3. Connect iCloud

Apple does not let other apps use your normal password, so you make a separate one for Eventide:

1. Go to [account.apple.com](https://account.apple.com/account/manage), **Sign-In and Security**, **App-Specific Passwords**. ([Apple's own guide](https://support.apple.com/en-us/102654). Two-factor authentication has to be on.)
2. Make one and copy it.
3. In Eventide, tap **Connect my calendar**, enter your Apple Account email and paste the password.

Every calendar in your iCloud appears, the ones others share with you too. Each person connects with their own Apple Account.

If you want to look around in your own calendars first, turn on **Only look, to begin with** before you connect. Nothing can then be changed from that phone, until you turn it off for a calendar: under *Calendars*, behind its three dots.

### The same on every device

Connect with the same Apple Account on each of your devices. On a computer, open the same address in a browser and connect there (more [below](#on-a-computer)). That account is your user, there is no other one to make. These are then the same everywhere:

- how the app looks, your place, the addresses of home and work, the names and colours you give to calendars, and most other settings;
- links you subscribe to, one for a work calendar included, and birthdays from your contacts;
- calendars that are only in Eventide, also those opened from a file.

Each device decides for itself which calendars are shown, how a week and the hours are laid out, whether it may only look, and what it notifies you of. If two devices were in use before they knew of each other, both keep all their links and calendars, the settings are those of the one you open first, and the other one offers *Keep the settings from here*.

*Calendars*, *iCloud* shows which devices take part, and when each of them was last there. If one is missing, open Eventide on it, and see to it that it is signed in to the same Apple Account. If something stands in the way, the menu says that links and settings do not go along, and the reason is in the same place.

To have each device by itself, turn off *The same on all your devices* in the same place. Nothing disappears from them, and your server deletes its copy.

### A work calendar from Outlook

It can be added to look at, not to change. In Outlook in the browser, go to **Settings**, **Calendar**, **Shared calendars**, and under **Publish a calendar** choose yours and press **Publish**. Copy the **ICS** link. In Eventide, open *Calendars*, *Connect or import*, and paste it there. Once is enough, your other devices then get it by themselves.

Anyone who has that link can read the calendar, so ask at work whether you may. If there is nothing to publish, your employer has turned it off. Eventide reads the link again every 15 minutes while it is open, but Outlook itself can take longer to update it. With notifications turned on, your server reads it too, about every half hour, and rings for what is in it.

If you ever change your Apple Account password, Apple cancels all app-specific passwords. Eventide then asks for a new one.

## 4. Notifications

Open *Calendars*, *Notifications*, and turn them on. The iPhone asks once whether Eventide may send them, and it only asks an app that was opened from the Home Screen. Each phone turns them on for itself. From then on your own server tells you, also while Eventide is closed:

- **before something begins:** when the alert in the event says so, or 15 minutes before when it has none;
- **when it is time to leave,** for an event with a travel time. Eventide can suggest one (*Driving there*, under *Good to know*);
- **what the day brings,** at seven in the morning: the weather, what is on, and birthdays. If you like, the day to come as well, the evening before;
- **what others do** in shared calendars, and invitations. Where the calendar server says who it was, their name is there too.

All of it can be changed there, and turned off for single calendars. A tap opens the event, where *Remind me again* rings once more later on.

The iPhone's own Calendar rings as well. To hear only Eventide, open the iPhone's *Settings*, then *Notifications*, *Calendar*, and turn them off there. Leave the calendars themselves on the phone: the car and Siri use them.

What is changed elsewhere is seen within about five minutes by day and twenty at night, what you do in Eventide at once. Silence at night is what the iPhone's *Focus* is for. The tests run against stand-ins for Apple's servers, and on a real iPhone it has worked, too. Still, press *Send a test* once, and leave the iPhone's own alerts on until you have seen Eventide ring for a real event.

If events are missing in it, or it says that your server can no longer read your calendars, sign in again in the app. The server uses the same app-specific password as you do.

## If it does not connect

The app says what went wrong:

| It says | What to do |
| --- | --- |
| The server has no SESSION_SECRET | Add the secret (step 2) and press **Deploy** there. |
| This installation only accepts the accounts its owner listed | Add that email to `ALLOWED_USERS`. |
| Apple did not accept that | Check the email address, or make a new app-specific password. |
| Apple's calendar server did not answer in time | Try again in a minute. If it stays that way, read on below. |
| Something in front of your server answered instead of it | In the Worker's **Settings**, **Domains & Routes**, turn off Cloudflare Access for its address. |
| Your server could not be reached | Try another network. Then open your address with `/api/me` behind it in a browser: "That request did not come from the app" means that the server is running. |

If that does not help, press **Copy an error report** on the page where you connect, and paste it to whoever is helping you. It tells what was tried and what came back. There are no names, titles, addresses or passwords in it.

## If Cloudflare cannot reach Apple

**It works with the real iCloud from a Cloudflare address, and changes arrive there.** The tests themselves run against stand-ins that behave like it, both on Node and on Cloudflare's own local runtime. To be on the safe side, begin with one unimportant event, and look for it in Apple's Calendar.

If step 1 works but the Cloudflare address does not, Apple is probably turning Cloudflare's servers away. Run Eventide at home instead, on a computer that stays on:

1. Install [Tailscale](https://tailscale.com) on that computer and on the phones, signed in to the same account.
2. Keep `npm start` running.
3. In a second terminal:

```bash
tailscale serve --bg 8787
```

It prints an `https` address that only your own devices can open. Install the app from that address, as in step 2.

## Where your data is

- **On each device:** a full copy of your calendars, so the app opens instantly and works offline.
- **At Apple:** your iCloud calendars themselves, as before. Stop using Eventide and nothing in them is lost.
- **On your server, so that every device has the same:** your settings, the links you subscribe to, and the calendars that are only in Eventide, with what is in them. Nothing of your iCloud calendars. It is deleted when you turn *The same on all your devices* off, or when no device has asked for it for 400 days.
- **On your server, with notifications on:** it has to look at your calendars while the app is closed. So it keeps your app-specific password, the events still to come, the birthdays if you have those in Eventide, what you want to be told, and the address of each phone at Apple. It is deleted when the last phone turns notifications off or signs out.
- **On your server, with both of these off:** nothing but a note that they are off. It passes requests on to iCloud. Your app-specific password sits in an encrypted cookie on the device, and only your server has the key.

What the server keeps is encrypted with `SESSION_SECRET`. On Cloudflare it lies in Durable Objects of your own account, at home in the `.data` folder.

- **Notifications** travel through Apple's servers, encrypted so that only your phone can read them.
- **Birthdays:** if you ask for them, the app looks once a day whether your iCloud contacts have changed, and then fetches the cards of those with a birthday. iCloud sends whole cards. The app keeps the name and the date of birth and throws the rest away; your server only passes them on.
- **Addresses** are looked up while you type in the *Place* field of an event, at [Photon](https://photon.komoot.io), a free service on top of [OpenStreetMap](https://www.openstreetmap.org/copyright). It receives what you type there, roughly where your calendar's place is (to about 10 km), your IP address and the address of your Eventide. The same goes for a place you name while writing something new ("at Corner Café"): those words are looked up, and nothing else about the event.
- **Driving times** are asked for only once you have given an address under *Home and work*. When you open or write an event with a spot on the map, your server passes on two places, that one and where you set out from, to a free route service on top of OpenStreetMap ([routing.openstreetmap.de](https://routing.openstreetmap.de), or [OSRM's own](https://project-osrm.org) when that does not answer). It sees neither your IP address nor what the event is. On Cloudflare it does see which server asks: every request from there carries the name of your address (`yourname.workers.dev`), and so your name, if you chose that. The answer stays on the device for a month, so nothing is asked twice. Take the addresses away, and nobody is asked.
- **Weather** comes from [Open-Meteo](https://open-meteo.com), which receives the coordinates of the place you picked, your IP address and the address of your Eventide. No account, no events.

Signing out removes from the device all that is at Apple or kept on your server, and it comes back when you sign in again. To cut off access completely, delete the app-specific password at Apple.

## Good to know

- **English and Norwegian:** the app follows the language of the phone, and *Settings*, *Language and region* changes it. What the app says is quoted in English here.
- **Write it as you would say it:** "Dinner with Kim Friday 19:30 at Corner Café". English always works, and so does the language of the phone or of the country it lives in if that is German, Dutch, Norwegian, Danish, Swedish, French, Spanish or Italian. Words in quotes are left alone, and the buttons below the line change what was understood.
- **Places:** type a name or an address into *Place* and choose from the list, or name it in the sentence ("at Corner Café", "på Kontrast") and choose below it. The event then has the full address and the spot on the map, which is what Maps and a car's navigation go by. Next time the name is enough. Under *Settings*, *Place* you say where it should look first.
- **Driving there:** give your address under *Settings*, *Home and work*, and that of your work if you like. An event with a spot on the map then says how long the drive is and when to leave. *Add* makes it the travel time of the event, so it is saved there, for everyone in a shared calendar. It is counted without traffic and rounded up to five minutes; in the rush hour, choose more yourself. This has been tested with the same routing program on a small made-up map, not yet against the service that is asked.
- **What’s new**, under *Calendars*, tells what has been added, moved or deleted in shared calendars and in subscribed ones since you last looked. A dot at the top says when there is something, and with notifications on there is a number on the app's icon.
- **Invitations** wait there, too. An event somebody has invited you to asks *Going*, *Maybe* or *Not going*, for one date or for the whole series, and iCloud passes the answer on to whoever invited you, a few seconds later, when it can no longer be taken back. What you say no to is no longer among your days; the search still finds it, if you change your mind.
- **Birthdays** are in no calendar at iCloud: Apple's app works them out from your contacts. *Calendars*, *Birthdays from your contacts* does the same here, with their age.
- **Recently deleted** keeps what you delete for 30 days, and what others delete in calendars you may change. *Put back* brings it back as it was, single dates of a series included. The list is on this device only.
- **Sets** of calendars: untick what you do not want to see, press *Set* and give it a name. A tap changes between them; on a keyboard it is 1 to 9, and 0 for all.
- **One calendar alone:** press its name above the month or the year. On a computer the week goes on with it, and so does the paper. What you add meanwhile goes into that calendar, unless you say otherwise.
- **The same event in two calendars** is shown once, with both colours. *Copy* on an event puts it into another calendar, with title, time and place or only as *Busy*. A copy does not follow when the first one moves.
- **Laid out as you like it:** under *Calendars*, *Appearance*, *Layout*, choose how high the sky is and what is in it, how large the text and how high the waves are, how much room there is between the lines, what is told about a day (weather, end times, places, week numbers, moons), what the app opens with, and on which side the plus button is. The days change behind it as you choose. *Back to the usual* undoes all of it.
- **Those at home:** under *Calendars*, *People*, give the names of the family. An event with one of them in its title then has their letter on its dot, so a glance tells whose it is. If you want the names without the letters, turn them off there.
- **A week** opens as cards on a phone. *Hours* and *3 days* are beside them, and what you choose stays.
- **Search for a date** ("12 March", "next friday", "June 2028") to go there.
- **Hold an event** for its menu, or hold and drag it to another day or hour: in the list, the month and the week, and from the page of a day to the week at its top. With a mouse, drag right away, also between the list and the month or week beside it; the menu is on the right button, and Escape cancels. Held at the side of a week, a month or a day, the page turns.
- **Two fingers** stretch the hours, and switch the month between waves and titles. **Turn the phone sideways** for the week across the whole screen.
- **Subscribed calendars** (school, sports, bin days) can be added by link under *Calendars*, *Connect or import*.
- **Alerts** are saved in the event, so the iPhone's own Calendar app knows them as well. Eventide rings for them once its notifications are on (step 4).
- **When you open it,** the app shows what it looked like last until it is ready, which takes a moment on a phone. What it shows then is kept on the phone only.
- Not possible for a web app on iPhone: Home Screen widgets, buttons in the notifications themselves, an Apple Watch app, iCloud Reminders. To-dos in Eventide are ordinary all-day events with a tick box.
- Not included: inviting people to an event, and creating or sharing an iCloud calendar. Do those in Apple's Calendar and they show up here. When a change of yours would be told to guests, Eventide asks first.
- **Larger text:** the app follows the text size chosen for the whole iPhone, under *Settings*, *Display & Brightness*, *Text Size*. The days can be written larger still, under *Layout*.
- New events go into your first calendar that is *not* shared, until you choose another in **Calendars**.
- Changes made elsewhere arrive when you open the app, and about every 90 seconds while it is open. Subscribed calendars are read again every 15 minutes.

## On a computer

- **Install it,** and it has a window and an icon of its own: in Chrome or Edge with the button at the right end of the address bar, or *Install on this device* at the end of the settings, in Safari on a Mac with *File*, *Add to Dock*. In Chrome and Edge, a right click on the icon then offers something new and the search, and calendar files (`.ics`) and `webcal:` links can open in Eventide. This last part has been tested with a stand-in for Windows, not yet on a real one.
- **Browsers:** it has been tested in Chrome, in Firefox and in the engine of Safari. Edge has the same engine as Chrome.
- **The bar at the top** has the views, *Today*, back and on, and the plus button. The button at its left end, or L, hides the list of days, and the month or the week gets the whole window.
- **Go to a date:** click the heading (*December*, *Week 52*, the weekday on a day's page), or press G, and type the date or pick it. In the year shown as dates, a click on one opens that day.
- **Click an event** and it opens as a card beside it. The next click goes on to another one, the arrows go through the day, a double click is for editing. Everything else is on the right button, also on empty days and hours. The text on a card can be marked and copied.
- **Calls:** a meeting in Teams, Zoom or Google Meet has *Join the call* on its card and on the right button, and J does the same while the card is open. With notifications on, the one before the meeting has that button as well. iPhones show no buttons on notifications from the web.
- **Back** in the browser, or the button on the side of a mouse, closes what is open, and then goes back to the view before.
- **Something new:** click an hour, or drag for as long as it lasts. In the month, double-click a day, or drag across several.
- **Dates and times** can be typed the way you say them ("fri", "3 Jan", "930"), or picked from the small month and the list below the field. Ctrl or ⌘ with Enter saves from anywhere.
- **Copy and paste:** Ctrl or ⌘ with C on an event, and with V over another day or hour. Any other text that is pasted, or dropped on a day, becomes something new there.
- **Calendar files** can be dropped on the window. You see what is in them and choose the calendar they go into. The list of guests stays behind, or iCloud would write to all of them.
- **On paper:** Ctrl or ⌘ with P prints the month, the week, the year or the day that is on show, laid out for the sheet. A very full month takes two.
- **Weekdays,** above the week, leaves out Saturday and Sunday on this computer.
- **Keys:** N for something new, / to search, T for today, D, W, M and Y for the views, the arrows to move on, and Ctrl or ⌘ with Z to take back the last change. ? shows all of them. Once Tab has come to a day of the list or of the month, the arrows go from day to day.

## Settings for the server

| Name | What it does |
| --- | --- |
| `ALLOWED_USERS` | Only these Apple Accounts may sign in, separated by commas. |
| `SESSION_SECRET` | The key for the encrypted cookie and for all that the server keeps. Made for you. Change it to sign everybody out and delete the rest. |
| `CALDAV_SERVERS` | Other CalDAV servers to offer besides iCloud, for example `https://dav.example.com`. |
| `ROUTE_SERVERS` | Your own service for driving times, if you run one: the address of an [OSRM](https://project-osrm.org) server. With several, separated by commas, the next is asked when one does not answer. |
| `CHECK_EVERY` | How often the server looks for changes while notifications are on, in minutes. Left out: every 5 by day, every 20 at night. |

On Cloudflare the first two are in `.data/cloudflare-secrets.json`; edit it and run `npm run deploy` again. At home, set them as environment variables. **Do not share the `.data` folder.**

## Changing the app

```bash
npm install
```

```bash
npm run dev
```

`npm run build` makes a new version of what `npm start` and `npm run deploy` use. The app always opens from the copy on the device, so after a deploy the old version shows first. The new one takes over by itself a few seconds later and says so, but never while somebody is in the middle of something: then there is a message, and it waits until they come back to the app. An app that stays open looks for a new version whenever somebody comes back to it, and every half hour. `npm test` runs the unit tests. `npm run test:sync` and `npm run test:views` drive the real app in a browser and need Playwright.

| Folder | What is in it |
| --- | --- |
| `src/core` | The calendar itself: dates, time zones, repeats, holidays, sun and moon, colours. No screens. |
| `src/data` | Storage on the device and the sync with iCloud. |
| `src/views`, `src/ui` | What you see and touch. |
| `server` | The part that talks to Apple, sends the notifications and keeps what is to be the same on every device, for Node and (through `worker.ts`) Cloudflare. |

Typefaces: Familjen Grotesk, Newsreader and Anybody (SIL Open Font License). Icons: Phosphor (MIT). Both come with the app and load from nowhere else. Their licences are in `public/licenses.txt`.

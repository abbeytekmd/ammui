# Home Hub (AMMUI)

A web based home hub to manage and play your music, video and photo files. Send them to Sonos, TV, etc., a flexible slideshow, some smart home capabilities, calendar display, a basic meal manager and even a couple of little games. 
<table>
<tr>
<td><img src="images/ammui-music.png" /><br/><b>Music</b> - browse your library and play to Sonos, DLNA or AirPlay</td>
<td><img src="images/ammui-slideshow-calendar.png" /><br/><b>Slideshow</b> - family photos with today's calendar alongside</td>
</tr>
<tr>
<td><img src="images/ammui-calendar.png" /><br/><b>Calendar</b> - shared family calendars</td>
<td><img src="images/ammui-smarthome.png" /><br/><b>Controls</b> - smart plugs and Twinkly lights</td>
</tr>
<tr>
<td><img src="images/ammui-energy.png" /><br/><b>Energy</b> - electricity and gas use from your smart meter</td>
<td></td>
</tr>
</table>

## Features

* Maintain a local library of music, photos and videos.
* Send to local players (Sonos and DLNA players. Some Airplay support)
* Play on Bluetooth speakers paired with the server, or speakers wired to it, controlled from any device (see [Bluetooth and Wired Speakers](#bluetooth-and-wired-speakers)).
* Send from other local DLNA servers (Subsonic, MiniDLNA/ReadyDLNA, etc.)
* Display a slideshow of photos. Modes are: All, On this day, Favorites, Recent, Music (album art of playing track)
* Tag photos with the people in them: teach it who's who from a few faces, then let it tag a whole folder. Recognition runs in your browser, so photos never leave your network (see [Face Tagging](#face-tagging)).
* Find duplicate photos in a folder (exact copies, and resized or re-saved ones) and delete the extra copies, keeping the best (see [Finding Duplicate Photos](#finding-duplicate-photos)).
* Album art can be retrieved from discogs (via a Discogs API key)
* Lyrics from LRCLIB shown in the slideshow's Music mode. Sync'd as closely as possible.
* Identify untagged music tracks via AcoustID and fill in Title/Artist/Album/Year (via an AcoustID API key).
* Watch a track's music video on YouTube, right from the track list (via a YouTube API key - see [Music Videos](#music-videos)).
* Voice commands: say "play Wonderwall by Oasis", "queue the album Rumours", "next", "stop", "turn on the Christmas tree" (see [Voice Commands](#voice-commands)).
* Switch TP-Link Tapo and Kasa smart plugs and Twinkly lights on and off, and dim Twinkly lights, from the Controls tab (see [Controls](#controls)). Plugs that measure power (such as the Tapo P110) show how many watts they're drawing.
* See and change your tado° heating from the Controls tab: each room's temperature and humidity, what it's heating to, and its next scheduled change. Raise or lower a room, turn it off, or put it back on its schedule (see [Heating (tado°)](#heating-tado)).
* See and control your Bosch (Home Connect) appliances from the Controls tab: dishwashers, ovens, washers, dryers, fridges, coffee machines, hoods, robots and more. See what each is doing, when it will be done, and its warnings; start a program with its temperature, spin, strength, timer or a delay, or stop it; and change settings such as a fridge's temperature (see [Appliances (Bosch Home Connect)](#appliances-bosch-home-connect)).
* Set countdowns and on/off schedules that are kept on the plugs and lights themselves, so they run even when AMMUI is off. Each card has a clock face shaded for the hours it's scheduled on (see [Timers](#timers)).
* See your home's electricity and gas use, and its cost, from your smart meter on the Energy tab: today so far, the last 7 days, last month and the last 12 months, compared with earlier weeks and months (via a free Bright account - see [Energy](#energy)). It shows your tariff too, and **Test a Tariff** works out whether a new deal would have been cheaper over the last 12 months (see [Test a Tariff](#test-a-tariff)).
* Family calendar: a month view of shared calendars from Google Calendar or any other iCal feed, each in its own colour and easy to show or hide, alongside your own entries with repeats and colour-coded tags. Today's events can show next to the slideshow.
* Meal planning with **items**. An item is either a single thing (e.g. Peas), with its quantity for one person, a picture and calories, or made of other items (e.g. Mash, Roast chicken), each at the amount it uses; those can be made of others in turn. Items are made and changed in the **item builder**, which searches Open Food Facts for a single item's name and picture, and your items for what one is made of. Plan a meal on the Meals tab's own Calendar by adding one or more items (or making a new one there and then), an optional name (e.g. *Sunday roast*) and which family members are eating. Meals stay off the main Calendar. A **meal plan** of 1 to 8 weeks gives a meal for each day, and a day's meal can repeat every so many days or weeks within the plan (e.g. pizza every Friday); from the date its Day 1 falls on it repeats on the Meals calendar, where days without a meal show the planned one faded, and adding a meal starts with the planned one (change it before saving if you like). The Meals tab has Calendar, Meal Plan and Items tabs down the left, with the shopping list alongside. Items are included in the backup (see [Backup and restore](#backup-and-restore)).
* Shopping lists, opened from the Meals tab or by tapping one on the slideshow, typed or by voice ("add milk"). Keep as many as you like (e.g. Groceries, Hardware): add, rename and delete them from the tabs along the top of the shopping list, and switch between them with the same tabs on the slideshow. It shares the items list with the meals: saved single items are suggested as you type, and new ones are added to it. Each item shows a picture of a matching product from Open Food Facts, preferring your supermarket's own brand if one is picked in Settings → General. Click a picture to choose a different product; the choice is kept for that item.
* Calories, protein, carbs, fat and alcohol units for each item and meal per person, from items looked up once in the UK food tables, Open Food Facts or the USDA database, or typed in (see [Calories](#calories)).
* Health tab: a tab for each family member with everything their Fitbit or Pixel Watch records: steps, distance, floors, calories, active zone minutes, time sitting, workouts, resting heart rate, heart rate variability, time in heart rate zones, sleep stages, breathing rate, blood oxygen, skin temperature, weight, body fat, BMI, cardio fitness, and logged water and food. A Family tab puts today's steps in a leaderboard and everyone's day side by side. Uses the Google Health API: make a Google Cloud OAuth client (Web application, redirect URI `https://www.google.com`) with the Google Health API's read-only activity and fitness, health metrics and measurements, sleep and nutrition scopes, add it in Settings → Integrations, then link each person's Google account from their card on the Health tab.
* Daily word game on the Games tab: guess the five-letter word in six tries, using a UK English dictionary. Everyone gets the same word each day, and each player keeps their own stats and streaks (see [Games](#games)). Everyone's attempts today show as colour grids, including players on servers linked by the Peer Link, labelled with their server. Those players can only play on their own server, and their names can't be taken by a new family member here.
* Linkword on the Games tab: a new grid of linked letters every day, to find all the words in by tracing along the links. Links fade as the words that use them are found. Each player's progress and streaks are kept on the server, and everyone's progress shows on the tab.
* Sync library to an S3 storage provider (AWS, Wasabi, etc.). Use as backup by turning on S3 versioning.
* Peer link: another AMMUI server's shared music, pictures and videos, on your network or over the internet, appear as one more media server: browse, play on any player, search, slideshow and download from it like the others. Encrypted, password protected, and off unless switched on (see [Peer Link](#peer-link)).

## My journey to here...
I'd been using an Amazon Echo Show for a while. It was great but...
* I have a library of mp3s and was paying a subscription to a music service I could manage without.
* I have a library of photos. To get them on the Echo, I had to upload them to AWS.
* I didn't really have a backup strategy for the above.
* I'd get Adverts :-(
* I never really got the on-this-day slideshow I wanted. It didn't seem to quite work.
* It didn't hook in with my Google Calendars very well.
* I didn't really get the UI. Settings seemed hard to find, if they were there at all. I've designed a lot of UI heavy products and wanted something that made sense to me.
Some of this stuff may have changed since then but I wanted a home hub that's not tied too much to one company's ecosystem, that covers a diverse range of functions, that is built with a decent UI, that can run on a wide range of hardware and that isn't too expensive to deploy. 
## Target Hardware

The install contains the media server and a built in webserver to serve the UI. It should run on anything that can run node.js (Windows/Linux/MacOS) and will need storage space for the media library. The UI runs from a browser so any device with one should work. It can be on the same machine as the server and/or on any device on the local network to it. A touchscreen is highly recommended.

I initially had this running on a headless linux box and accessed the UI from an Android tablet, my work PC, my IPhone and a Raspberry PI 5 connected to a 15" display. I currently run the whole thing on a DELL Touchscreen All-In-One Optiplex 3011, bought from ebay for 70 quid, and it works really well.

## 🚀 Installation

### Windows

1. **Download the installer**: [ammui-setup.cmd](https://github.com/abbeytekmd/ammui/raw/main/installer/ammui-setup.cmd). If the link opens as text in your browser, go back, right-click it and choose *Save link as…*. If the browser says the file isn't commonly downloaded, choose *Keep*.
2. **Run it**: double-click the downloaded file. If Windows SmartScreen says "Windows protected your PC", choose *More info* → *Run anyway*.
3. **Answer the prompts** (see [What you may need to do](#what-you-may-need-to-do) below). Setup takes a few minutes, most of it downloading.
4. **Name your server**: when setup finishes, AMMUI opens in your browser at `https://localhost`. Give the server a name when asked, and you're ready to go.

The installer is a one-off: once AMMUI is set up you never need it again. AMMUI keeps itself up to date.

#### What it installs

Anything already on the PC is left alone, so only what's missing gets installed.

| What | Why | Where it goes |
|---|---|---|
| **Node.js** (current LTS, v22.13 or newer needed) | Runs AMMUI | Installed for all users with winget, or from nodejs.org if winget isn't available |
| **Git** | Downloads the AMMUI code from GitHub | Installed with winget. If that isn't possible, the code is downloaded as a zip file instead |
| **AMMUI** and its packages | The app itself | `%USERPROFILE%\ammui` (your user folder). Your database, settings, certificates and local library are kept here too |
| **ffmpeg** (optional) | AirPlay, photo and video thumbnails, local playback of YouTube videos | `ffmpeg.exe` and `ffprobe.exe` in the AMMUI folder |
| **yt-dlp** (optional) | Plays YouTube videos that have embedding disabled | `yt-dlp.exe` in the AMMUI folder |
| **fpcalc** (Chromaprint, optional) | "Identify with AcoustID" | `fpcalc.exe` in the AMMUI folder |
| **mpv** (optional) | Playing on [Bluetooth and wired speakers](#bluetooth-and-wired-speakers) connected to the PC | `mpv.exe` in the AMMUI folder |

It also adds these shortcuts:

* **AMMUI Server** on the desktop and in the Start menu: starts the server. Its window shows the server log; close the window to stop AMMUI.
* **AMMUI Server** in the Startup folder (`shell:startup`): starts AMMUI, minimised, every time you sign in to Windows.
* **AMMUI Kiosk** on the desktop: opens AMMUI full screen in Chrome (or Edge if Chrome isn't installed), for a dedicated display such as a wall-mounted screen or an all-in-one PC. Press Alt+F4 to close it. It needs the server to be running.

AMMUI is also listed in *Settings → Apps* as **AMMUI Media Hub**, so it can be uninstalled like any other program (see [Uninstalling](#uninstalling)).

#### What you may need to do

* **Allow the download and the file to run**: see steps 1 and 2 above. The installer is a plain script, so you can open it in Notepad to see exactly what it does.
* **Approve installs**: if Node.js or Git need installing, Windows asks for permission (*Yes* in the User Account Control prompt). This needs an administrator account or password.
* **Let AMMUI through the firewall**: if Windows Defender Firewall would stop players (Sonos, DLNA, AirPlay) and other devices reaching AMMUI, the installer adds a rule allowing it on private networks, removing any rule that blocks Node.js. Windows asks for an administrator to confirm. If your network is set to *Public*, the installer says so: change it to *Private* (Settings > Network & internet), or players won't be found.
* **Trust the AMMUI certificate**: AMMUI runs over HTTPS with its own certificate (see [Secure Access (HTTPS)](#secure-access-https)). The installer offers to trust it on this PC. Choose *Yes* in the Windows security warning so the browser and the kiosk don't show a certificate warning. Choosing *No* is safe; the browser will just warn you each time.
* **Set up your other devices**: open `https://<this PC's name or IP address>/` on a tablet, phone or other computer. To stop the certificate warning there, install the certificate on each device as described in [Getting rid of the browser warning](#getting-rid-of-the-browser-warning).
* **Add API keys** (optional) under **Server Settings → Integrations**: a Discogs token (album art), an AcoustID key (identify tracks by their audio) and a YouTube key (music videos).

If something goes wrong the installer stops with a message in red and waits for a key press so you can read it. Fix the problem it describes and run the installer again; it carries on from where it got to.

#### Options

Run the installer from a command prompt to change what it does:

* Install somewhere other than your user folder: `ammui-setup.cmd D:\ammui`
* `set AMMUI_NO_EXTRAS=1` first to skip ffmpeg, yt-dlp, fpcalc and mpv.
* `set AMMUI_NO_STARTUP=1` first so AMMUI doesn't start when you sign in to Windows.
* `set AMMUI_NO_RUN=1` first to set everything up without starting the server.
* Or run it straight from a PowerShell window without saving the file: `irm https://raw.githubusercontent.com/abbeytekmd/ammui/main/installer/ammui-setup.cmd | iex`

### Linux

Open a terminal and run:

```bash
curl -fsSL https://raw.githubusercontent.com/abbeytekmd/ammui/main/installer/ammui-setup.sh | bash
```

Or download [ammui-setup.sh](https://github.com/abbeytekmd/ammui/raw/main/installer/ammui-setup.sh) and run `bash ammui-setup.sh`. Run it as your normal user, not with `sudo`: it asks for your password only when it needs to install system packages, add the AMMUI service or trust the certificate. It works on Debian, Ubuntu, Raspberry Pi OS, Fedora, Arch, openSUSE and most other distributions (apt, dnf, pacman or zypper).

Like the Windows installer it's a one-off, and running it again updates AMMUI and repairs anything missing.

#### What it installs

| What | Why | Where it goes |
|---|---|---|
| **Node.js** (current LTS, v22.13 or newer needed) | Runs AMMUI | Only if the installed one is missing or too old: the official build from nodejs.org, in `~/.local/share/ammui/node` (no root needed) |
| **Git** | Downloads the AMMUI code from GitHub | Your package manager. If that isn't possible, the code is downloaded as a tar file instead |
| **AMMUI** and its packages | The app itself | `~/ammui`. Your database, settings, certificates and local library are kept here too |
| **ffmpeg** (optional) | AirPlay, photo and video thumbnails, local playback of YouTube videos | Your package manager, or a static build in the AMMUI folder |
| **yt-dlp** (optional) | Plays YouTube videos that have embedding disabled | `yt-dlp` in the AMMUI folder (distribution packages are usually too old) |
| **fpcalc** (Chromaprint, optional) | "Identify with AcoustID" | Your package manager, or the Chromaprint build in the AMMUI folder (x86-64 only) |
| **mpv** (optional) | Playing on [Bluetooth and wired speakers](#bluetooth-and-wired-speakers) connected to the computer | Your package manager |

It also adds:

* An **`ammui` system service** that starts AMMUI with the computer, before anyone logs in, so players can reach it on a headless box too. It runs as you (so it uses your `~/ammui` folder), and Update & Restart in the app restarts it through systemd. Its log is `~/.local/share/ammui/server.log` (the one before the last restart is `server.log.old`); stop and start it with `sudo systemctl stop ammui` / `sudo systemctl start ammui`.
* A **login entry** (`~/.config/autostart/ammui.desktop`) that opens AMMUI in a browser when you log in to the desktop, using the command in **Settings > Startup**. If nothing is set there yet, the installer offers to set it to the browser it finds (Firefox first, then Chrome, Chromium or Edge). Set the computer to log you in automatically if it's a dedicated display.
* **AMMUI Server** in the applications menu and on the desktop: starts the service if it isn't running and shows its log.
* **AMMUI Kiosk** in the applications menu and on the desktop, if Chrome, Chromium or Edge is installed: opens AMMUI full screen, for a dedicated display such as a Raspberry Pi with a touchscreen. Press Alt+F4 to close it.
* **Uninstall AMMUI** in the applications menu (see [Uninstalling](#uninstalling)).

It offers to trust the AMMUI certificate for Chrome/Chromium (this user's NSS database, using `certutil`), for the system, and for Firefox, which keeps its own list: it adds the certificate to your existing Firefox profiles and adds a Firefox policy (`/etc/firefox/policies/policies.json`) that installs it in any profile, including new ones. Because of the policy, Firefox's settings say the browser is "managed by your organization". Restart Firefox afterwards if it was open.

If a firewall (ufw or firewalld) is running, allow TCP ports 80 and 443 (or the ports the installer chose instead) and UPnP/mDNS discovery (UDP 1900 and 5353), otherwise your players and other devices can't connect.

#### Options

* Install somewhere other than `~/ammui`: `bash ammui-setup.sh /srv/ammui` (or `curl ... | bash -s -- /srv/ammui`).
* `AMMUI_NO_EXTRAS=1` skips ffmpeg, yt-dlp, fpcalc and mpv.
* `AMMUI_NO_STARTUP=1` doesn't add the service or the login entry (and removes them if an earlier run added them); the installer then runs AMMUI in the terminal until you press Ctrl+C.
* `AMMUI_NO_RUN=1` sets everything up without starting the server.

Set them before the command, e.g. `curl -fsSL https://raw.githubusercontent.com/abbeytekmd/ammui/main/installer/ammui-setup.sh | AMMUI_NO_EXTRAS=1 bash`.

Run it as the user who will log in and use AMMUI; it refuses to run as root. To set it up for another account, run it as that user (for example `sudo -iu kiosk`, then the command above). Without systemd, or without sudo to add the service, the login entry starts the server too, so AMMUI then runs only while you're logged in. Running it over an install from an older installer removes the old per-user `ammui` service.

### Other platforms (manual install)

AMMUI can be installed by hand on any system that runs Node.js.

#### Prerequisites
*   Node.js (v22.13 or higher, for its built-in SQLite)
*   npm
*   Git

#### Installation

1.  Clone the repository:
    ```bash
    git clone https://github.com/abbeytekmd/ammui.git
    cd ammui
    ```

2.  Install dependencies:
    ```bash
    npm install
    ```

3. Install ffmpeg for Airplay support, photo/video thumbnails and local playback of YouTube videos.
    ```bash
    sudo apt-get install ffmpeg
    ```
    or just download/install the package on Windows.

4. Install Chromaprint (`fpcalc`) for "Identify with AcoustID".
    ```bash
    sudo apt-get install libchromaprint-tools
    ```
    or on Windows download the Chromaprint build and put `fpcalc.exe` on your PATH. Then add a free AcoustID API key under Settings → Integrations.

5. Install [yt-dlp](https://github.com/yt-dlp/yt-dlp) so YouTube videos that have embedding disabled can still play locally (in the "Video" button on a track) instead of opening on youtube.com.
    ```bash
    sudo apt-get install yt-dlp
    ```
    or on Windows download `yt-dlp.exe` and put it on your PATH. ffmpeg (step 3) is also required for this: the video is copied and the audio re-encoded to AAC on the fly, as YouTube's Opus audio could drop out partway through playback.

6. Install [mpv](https://mpv.io/installation/) to play on [Bluetooth and wired speakers](#bluetooth-and-wired-speakers) connected to the server.
    ```bash
    sudo apt-get install mpv
    ```
    or on Windows put `mpv.exe` in the AMMUI folder.

#### Usage

1.  Start the application:
    ```bash
    npm start
    ```

2.  Open your browser and navigate to:
    ```
    https://localhost
    ```
    From another device use the server's address instead, e.g. `https://192.168.0.2`. The browser warns about the certificate until you trust it - see [Secure Access (HTTPS)](#secure-access-https). `http://localhost` also works and redirects to the HTTPS address.

#### Adding the optional programs later

*Settings → Tools* lists the separate programs AMMUI uses and whether each one was found. **Install** next to a missing one adds it to the server the same way the installer does. On Linux, where a package needs an administrator's password that the page can't ask for, it shows the command to run on the server instead.

## Uninstalling

### Windows

1. Open *Settings → Apps → Installed apps* (on Windows 10: *Settings → Apps → Apps & features*). AMMUI is also listed in *Control Panel → Programs and Features*.
2. Find **AMMUI Media Hub**, open its menu (**⋯**) and choose *Uninstall*.
3. Confirm that you want to remove AMMUI.
4. Choose whether to **delete the AMMUI folder** (`%USERPROFILE%\ammui`, or wherever you installed it). This folder holds your AMMUI database and settings, and the local library: the music, photos and videos added to AMMUI's own server.
   * **No** (the default) keeps the folder, so nothing you added to AMMUI is lost and you can reinstall into it later.
   * **Yes** deletes it and everything in it. Back up anything you want to keep first (see [Backup and restore](#backup-and-restore)).
5. If Windows asks whether to delete the AMMUI certificate from the root store, choose *Yes*.

The uninstaller removes:

* the running AMMUI server and any open kiosk window (they're stopped first)
* the **AMMUI Server** shortcuts (desktop, Start menu and Startup folder) and the **AMMUI Kiosk** shortcut
* this PC's trust in AMMUI's certificate
* the AMMUI entry in *Settings → Apps*
* `%LOCALAPPDATA%\AMMUI` (the icon, the kiosk browser's profile and the uninstaller itself)
* the AMMUI folder, only if you said *Yes* in step 4

It leaves alone:

* **Node.js and Git**, as other programs may use them. Remove them from *Settings → Apps* if you don't need them.
* Music, photo and video folders elsewhere on your PC or network that AMMUI was browsing.
* Certificates installed on your other devices (tablets, phones, other PCs). Remove those in each device's certificate settings if you want to.

If the AMMUI entry is missing from *Settings → Apps*, run the uninstaller by hand from a command prompt:

```
powershell -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\AMMUI\uninstall.ps1"
```

### Linux

Choose **Uninstall AMMUI** in the applications menu, or run `bash ~/.local/share/ammui/uninstall.sh`. As on Windows it asks whether to delete the AMMUI folder (default: keep it), then stops the server and removes the service, the login entry, the menu and desktop entries, the certificate trust, and `~/.local/share/ammui` (including the copy of Node.js the installer added, if any). Git and system packages such as ffmpeg are left installed.

### Other platforms

Stop the server (Ctrl+C in its terminal, or stop the service if you set one up), then delete the folder you cloned AMMUI into. As on Windows, that folder holds the database, settings and local library, so back up anything you want to keep first.

## Slideshow:
* Starts after the app has been idle for a while and moves to the next photo on a timer. Set both in Settings > General (0 turns either timer off). It won't start while a game is in progress.
* iPhone Live Photos can play in the slideshow: check **Include videos** in Settings > General. When files are imported, a video with a photo of the same name beside it (a Live Photo's video) is filed next to the photo in the pictures folder rather than with the videos, and the slideshow plays it in place of the photo. Any other video in the slideshow's folder is included too. A video plays silently unless **Play video sound** is on; a short one stays on its last frame for the rest of the photo time, and a long one is cut short after **Play each video for up to** seconds.
* In the photo browser's grid view, each photo's tags (such as the people [Face Tagging](#face-tagging) found) show under its name: the first three, then how many more. Rest the mouse on them to see them all.
* Along the bottom of the slideshow, the people tagged in the photo showing (the people [Face Tagging](#face-tagging) knows). Tap a name to take them off the photo, or **+** to show everyone and tap someone on (**New...** adds someone who isn't on the list yet: they're added to the people Tag Faces knows too, ready to be shown their faces); **Done** goes back to just those in the photo. Changes are saved straight away, and the photo browser's grid shows them too.
* In the photo browser, Live Photos have a **LIVE** badge, and resting the mouse on one in the grid plays its clip. Opening one plays its clip once and then settles on the photo; press and hold the photo to play it again, with sound.
* Apply rotation to photos and the server will remember.
* Delete a photo to hide it from the slideshow in future.
* Go back to the last picture in the slideshow in case you just missed it.
* Previous / next arrows and the close button are always on screen, so they work with a single tap on a touchscreen. Close sits at the end of the bar in the top right.
* Overlay pause and volume controls for current music player, if active.
* Photo date and device used info is shown if available.
* Photos with location data present will show a small map overlay. Click on map to show larger view. 

<img src="images/ammui-slideshow.png" width="300"/>
<img src="images/ammui-slideshow-map.png" width="300"/>

## Face Tagging

On a photo folder of the local library, the ☰ menu's **Tag Faces...** finds the faces in every photo in the folder and the folders inside it, and tags each photo with the names of the people it recognises.

1. Open **Tag Faces...** on a folder. It scans the photos, showing the faces as it goes. The first time, it downloads the face recognition models (about 12 MB, kept by the browser afterwards), and the first photo takes a few seconds longer while it warms up.
2. **Click faces to select them** (click again to deselect, or **Select All** on a group); they get a tick. Then put them right in one go:
   * **drag** them onto a person's name at the top, or their group, or just **click the name**, if they're that person;
   * press **+ New** (or drop them on it) for someone it doesn't know yet, and type their name. This teaches it who they are, so other faces like them may move up to them too;
   * press **Not them** if they aren't the person they're shown as: they go back to Not recognised and won't be matched to that person again;
   * drag them onto a group under Not recognised if they're that person, or onto **seen only once** to take them out of their group.
   Dragging a face that isn't selected moves just that face. Only the faces you move change place; moving faces onto a known person doesn't teach it anything new (tagging does), but a face taken off a person it was learned from is unlearned, so it doesn't spoil later scans.
3. **Recognised** lists the people it already knows, with each of their faces. A face only counts as someone when it's clearly them: close to them, closer to them than to anyone else, and (once it knows them from a few faces) close to more than one of those.
4. **Maybe** shows faces that are nearly someone, or could be one of two people. **Yes to All**, or select the right ones and drag them onto the name. Maybes aren't tagged until you say yes.
5. **Not recognised** groups faces that look like the same person. Type a name (or pick a known one) and press **Save** to teach it who the whole group is (move any that don't belong out first), or select some of them and press **+ New**. Groups are worked out from each face's closest look-alikes, so someone's photos stay together even when the oldest and newest don't look much alike.
6. **Matching** sets how alike a face must be to count: **Strict** misses more, **Loose** mistakes more. It's applied straight away.
7. **Tag N Photos** adds each person's name as a tag to the photos they're in. Tags already on a photo are kept. In grid view, the photos' tags show under them. It also learns from the faces you've just accepted: for each person, up to 8 that look least like what it knows already (a new angle, age or light), so it gets better at them folder by folder. Faces you confirmed by hand always count; automatic matches only if they were clear ones.

Good to know:
* The more faces a person is learned from, the better they're recognised, which is why tagging teaches it too. It keeps up to 200 faces per person. The people it knows are shown at the top. **×** forgets one (their tags stay on the photos).
* Each photo is only scanned once: going back to a folder is quick, and only new or changed photos are looked at. Scanning can be stopped and carried on later.
* Faces are found and recognised in the browser (with [face-api](https://github.com/vladmandic/face-api)). The server only keeps the people's names and face measurements (128 numbers per face), the scan results and the tags. Use Chrome, Edge or Safari on a computer for big folders; it's slower on a phone or tablet, and dragging faces needs a mouse.
* HEIC photos are scanned when ffmpeg (7.1 or newer) is installed (it converts them for the browser).
* The people it knows are backed up and restored with **Tags and photos**. The scan results aren't backed up; photos are just scanned again.


## Finding Duplicate Photos

On a photo folder of the local library, the ☰ menu's **Find Duplicates...** looks through every photo in the folder and the folders inside it for copies, and offers to delete the extra ones.

1. Choose what to look for under **Find**:
   * **Identical files only**: the very same file, saved more than once.
   * **Same photo** (the default): also copies that have been resized or re-saved, such as a smaller copy sent by message or exported from another app.
   * **Look-alikes too**: also photos that are very nearly the same, such as burst shots or small edits. Check these before deleting.
2. Each group shows its copies side by side with their folder, size in pixels and file size. The best copy is marked **Best**: the one with the most pixels, then the biggest file, then the oldest, then the plainest name (not "copy" or "(1)").
3. Extra copies are ticked for deleting where it's safe to guess: identical files, and smaller copies of the same photo. Look-alikes are never ticked for you. Click a photo to tick or untick it, or **Keep Best** to tick all but the best. At least one copy in each group is always kept.
4. **Delete N Photos** deletes the ticked photos from the library, after asking. This can't be undone.

Good to know:
* Each photo is fingerprinted once, from a tiny grey shrink of it, so looking again is quick; only new or changed photos are looked at. Finding can be stopped and carried on later.
* Only photos that could be exact copies (same file size and fingerprint) are read in full to compare their bytes.
* A Live Photo's video isn't deleted with its photo.

## Tablet/Phone mode
* Player / server switchable panes.

<img src="images/ammui-tablet-mode.png" width="600"/>

## Local DLNA Server
* Upload button to add music, photos and videos from the device you're using: pick individual files or a whole folder.
* Download buttons on music and photos from other servers to add a copy to the local server.
* Back up all local music, photo and video files, and everything else (meals, tags, settings...), to S3 compatible storage (I use Wasabi), and restore any of it from there, such as onto a new machine (see [Backup and restore](#backup-and-restore)).
* Several AMMUI servers can run on the same network and see each other's libraries. Give each one a different name (Server Settings → General).

## Bluetooth and Wired Speakers

AMMUI can play through the server's own audio outputs, so a Bluetooth speaker paired with the server becomes a player like any other: pick it in the list of players and control it from any device. No browser needs to stay open. It needs `mpv` on the server, which the installers add (*Settings → Tools* shows whether it's found).

1. Pair the speaker with the **server** in its operating system's Bluetooth settings. AMMUI doesn't do the pairing.
2. Within half a minute of connecting, the speaker appears under *Settings → Players → Bluetooth* and in the list of players. **Seek** looks for it straight away.

The server's other outputs (USB speakers, HDMI, headphone socket) are listed under *Settings → Players → Server Audio*. They start switched off, as a PC can have a lot of them; choose **Enable Everywhere** to use one.

* If a speaker is switched off or goes out of range, its player shows as offline and keeps its place in the playlist. Reconnect the speaker, then press Play to carry on.
* The playlist is kept in memory, so restarting the server clears it.
* Each speaker has its own playlist; they can't be grouped to play in step.
* To use a speaker paired with the tablet or phone you're looking at, choose the **Direct in the Browser** player instead.

### Linux servers without a desktop

Bluetooth sound goes through PipeWire (or PulseAudio), which runs for a logged-in user. AMMUI finds it when it belongs to the user AMMUI runs as, but on a machine nobody logs in to it has to be told to run:

1. Install PipeWire and its Bluetooth support: `sudo apt-get install pipewire pipewire-pulse wireplumber libspa-0.2-bluetooth`
2. Keep that user's services running without a login: `sudo loginctl enable-linger $USER`
3. WirePlumber (0.5 or newer) leaves Bluetooth alone unless someone is logged in at the screen. To change that, save this as `~/.config/wireplumber/wireplumber.conf.d/bluetooth-headless.conf`:
    ```
    wireplumber.profiles = {
      main = {
        monitor.bluez.seat-monitoring = disabled
      }
    }
    ```
4. Restart the machine, then pair the speaker with `bluetoothctl` (`scan on`, then `pair`, `trust` and `connect` with its address).

## Peer Link

Connects two AMMUI servers, such as yours and a relative's in another house, so each can use what the other shares as one of its media servers.

**On the server to share from**: *Server Settings → Peer Link → Let Other Servers Connect*. Set a password (at least 8 characters), and the port if 7443 doesn't suit, and tick the box. Give the other person this server's address, the port and the password.

**Choose what to share**: nothing is shared until you share it. In **Media**, open a folder's or file's ⋯ menu and set **Peer Share**:

* **On**: shared, along with everything in it.
* **Off**: not shared, nor anything in it.
* **As Parent** (the default): the same as the folder it's in. The music, pictures and videos folders themselves count as off.

So you can share a whole artist and switch one album off, or leave a folder off and switch on just one album inside it. The other server only sees what's shared (a folder that isn't shared but has something shared inside it shows just that). Anything set to **On** has a small share mark by its name (crossed out for **Off**); items left on **As Parent** aren't marked. *Server Settings → Peer Link → What's Shared* lists everything you've set. Renaming, moving or deleting things in AMMUI keeps their settings with them.

**On the server connecting**: *Server Settings → Peer Link → Connect to Another Server*. Enter the address (IP or host name), port and password, then **Connect**. The other server then appears in the list of media servers under its own name (**Open in Media** goes straight to it). Everything works as it does with any other media server: browsing with track tags and album covers, playing and queuing on any player (DLNA, Sonos, AirPlay or the browser), Find, voice commands, slideshows and downloading into your library. Its files stream through this server, so players on your network can play them without reaching the other server themselves. It can be renamed or switched off in *Devices* like any other server; **Forget** there removes the connection.

Good to know:

* The peer link has its own port, separate from the app. Only what's shared can be reached through it, read-only, and the logs if you allow it (see below). Settings, passwords, smart home and the rest of the app can't.
* Anyone who can use this AMMUI on your network can play what the other server shares with it, as with any other media server here.
* Connections are encrypted (TLS). The first time it connects, a server remembers the other one's certificate and won't connect to a different one after that without asking. If a server is reinstalled, or its `certs` folder is deleted, the other server shows **Trust the New Certificate**.
* The password is never sent, even encrypted: each server proves it knows it. Neither server stores the password itself. After 5 wrong passwords an address is blocked for 15 minutes.
* Unticking the box closes the port and cuts off everyone connected. Changing the password cuts them off until they enter the new one. The list under the settings shows who is connected now.
* **Seeing another server's logs**: on that server, tick **Let connected servers see this server's logs** in *Server Settings → Peer Link* (off to begin with). Then press **View Logs** by it in *Connect to Another Server* here, or pick it in the list above the log window in **Logs**. It works from the server that made the connection, and both need a version of AMMUI with this in. Logs name files, devices and addresses; keys and passwords in web addresses are blanked out.
* **Over the internet**: forward the port (TCP) on the sharing server's router to that machine, and connect to its public address (a dynamic DNS name helps if it changes). Use a long password.

## Music Videos
Watch a track's music video on YouTube, right from the track list. When the video ends, the player closes by itself.

> **A YouTube API key is required.** Without one nothing can be looked up, so tracks that haven't already been matched show no Video button. Create a free key in the Google Cloud console (enable the "YouTube Data API v3"), then paste it in **Settings → Integrations**. See [How music video matching works](#how-music-video-matching-works) for the details and quota limits.

### The Video button
* Solid: a video is known. Dashed ("Video?"): not searched yet (click to search now). Struck through ("No video"): searched and nothing was found (click to choose one).
* A gold star on the button shows how likely the video is to be the real thing:
  * **Full star** - found on the artist's own channel and it isn't a lyric, audio, visualiser, live, cover or remix upload.
  * **Half star** - a video from another channel that is titled "Official Video", or one you picked by hand from the search results.
  * **No star** - anything else, such as a lyric video or a live cut. It still plays.
* If a video is missing or wrong, open the track's File Information and choose "Find video on YouTube" to pick from the search results.
* The optional `yt-dlp` tool and ffmpeg let videos with embedding disabled play locally (see Getting Started).

## Voice Commands

Press the glowing **Voice** button at the right-hand end of the music browser's toolbar (or the one on the Controls tab) and say what you want. Music plays on the currently selected player, from the currently selected media server. Smart home commands work from either button and don't need a player selected.

| Say | What happens |
|---|---|
| "play Wonderwall by Oasis", or just "Wonderwall by Oasis" | Plays that track, replacing the playlist |
| "play the album Rumours", "play Rumours album" | Plays the whole album in track order |
| "play something by Queen", "play the band Oasis", "play Queen" | Plays up to 200 of the artist's tracks, shuffled |
| "shuffle Folklore" | Plays the album shuffled |
| "queue Wonderwall by Oasis", "add the album Rumours to the queue" | Adds to the end of the playlist without interrupting what's playing |
| "stop", "pause", "resume" / "carry on" | Playback controls |
| "next", "skip", "previous", "go back" | Moves through the playlist |
| "louder", "quieter", "volume 30", "volume max" | Changes the volume |
| "turn on the curtain", "switch the kettle off", "Christmas tree on" | Switches a plug, an outlet of a power strip, or a set of Twinkly lights |
| "turn off all the lights", "turn everything off" | Switches all the Twinkly lights, or every device |
| "set the Christmas tree to 40 percent", "dim the curtain to 20" | Sets the brightness of Twinkly lights (and turns them on) |
| "set the matrix to Snowstorm", "show Orbs in Orbit on the matrix", "make the tree red", "set the curtain to effect 3", "set all the lights to green" | Changes what Twinkly lights show: a scene from the Twinkly app by name, a colour, a built-in effect, or "the playlist" |

* A control word on its own is a command, but with "play" in front it's a search: "stop" stops the music, while "play Stop" finds a song called Stop.
* If a song and an album have the same name, the song is played unless you say "album".
* "play something by the Beatles" plays the song "Something" if the artist has one, and only otherwise plays a mix of their songs.
* Devices are matched by the names on the Controls tab, loosely: "the tree lights" finds "small christmas tree", and "matrix two" finds "matrix2". If two devices fit equally well, nothing is switched and it says which two it could be; renaming one in **Manage Plugs** fixes that. Hidden devices aren't switched by voice.
* Matching allows for how speech recognition writes things, so "rumors" finds "Rumours", "and" matches "&", "AC DC" finds "AC/DC", and your pronunciation of an artist's name doesn't have to produce the exact spelling.

### Requirements and privacy

* The page must be opened over HTTPS, as browsers only allow the microphone on secure pages (see [Secure Access (HTTPS)](#secure-access-https)).
* Works in Chrome, Edge and Safari. Firefox has no speech recognition, so the button is hidden there.
* The **browser** turns your speech into text using its maker's service: Chrome sends the audio to Google, Edge to Microsoft, and Safari uses Apple's recognition. Only the resulting text is sent to AMMUI, and finding the music and switching devices happens entirely on your server and network.

## Controls

The **Controls** tab shows a card for each smart plug and set of Twinkly lights on your network, with a button to switch it on and off. Plugs that measure power (such as the Tapo P110 and TP11) also show how much they're drawing, and Twinkly lights have a brightness slider. The cards refresh every 10 seconds while the tab is open, so a plug switched from its own app or button shows up here too.

Click a plug's power reading to see its energy history: today hour by hour, the last 30 days and the last 12 months. The plug records this itself, so it includes times when the AMMUI server was off. Kasa plugs don't keep hourly figures, so they show only today's total.

### Supported plugs

* **TP-Link Tapo** plugs (P100, P110, P115, TP11 and similar) on current firmware, which uses TP-Link's newest login (TPAP). Only single plugs for now, not Tapo power strips.
* **TP-Link Kasa** plugs and power strips on the original Kasa firmware.
* **Twinkly** lights (strings, curtains, trees and so on). They need no login. Turning them on brings back whatever they were last showing (a movie, playlist, colour or effect) since the server started, or the current movie otherwise.
  The **scene** button on a Twinkly card shows what the lights are playing and opens a list to change it: the movies sent to the lights from the Twinkly app (under their names in the app), the playlist if there is one, the five built-in effects, or a plain colour. Choosing one turns the lights on.
  Units paired in the Twinkly app (to show one picture across several sets) appear as a single card, under the main unit's name, and switch and dim together. Voice commands answer to any of the paired units' names.

Tapo and Kasa devices still on the older KLAP login are listed but can't be switched yet; the Plugs tab says so. Other plugs (Tuya / Smart Life, Shelly, Tasmota, Belkin WeMo and so on) aren't supported yet.

### Timers

The clock button on a card opens its **Timers**. These are kept on the plug or lights themselves, so they still run when the AMMUI server is off, and timers set in the Tapo, Kasa or Twinkly app show up here too.

Once a device has a schedule, its clock button becomes a small clock face for the current half of the day (labelled AM or PM), shaded for the hours it's scheduled to be on, with a hand at the current time. Hover over it to see the whole day's on-times.

* **Countdown** (Tapo and Kasa): turn the plug on or off after 15 minutes to 8 hours. A plug holds one countdown at a time.
* **Schedule** (Tapo and Kasa): turn the plug on or off at a time of day, every day or on the days you pick. A schedule can be switched off without deleting it. Sunrise and sunset schedules made in the app are listed but can only have their time changed to a fixed one.
* **Twinkly** lights have one daily on time and one daily off time, with no countdown and no choice of days. Saving a time also sets the lights' clock from the AMMUI server's clock, so if the server runs on a different timezone from your house, the times follow the server. Paired units are all set together.

Timers aren't offered on Kasa power strips yet.

### Setting up

1. Set the plugs up in the Tapo or Kasa app (or the lights in the Twinkly app) as usual, on the same network as the AMMUI server.
2. Open **Devices** from the menu and go to the **Plugs** tab. Plugs are found automatically when the server starts and every 10 minutes after that; press **Seek** to search now.
3. For Tapo plugs, enter the **email and password of the TP-Link account** the plugs were set up with, and press **Save & Connect**. It should say how many plugs it connected to. Kasa plugs on the original firmware and Twinkly lights don't need a login.
4. Rename a plug with the pencil button, or **Hide** one you don't want on the Controls tab. **Forget** removes a plug from the list; it comes back the next time it's found.

Plugs and lights take their names from the Tapo or Twinkly app unless you rename them here.

### Good to know

* **Everything stays on your network.** The password is checked by the plugs themselves, and switching never goes through TP-Link's cloud. The login is stored in the server's settings database.
* **A wrong password isn't retried.** Tapo plugs lock themselves for a while after too many failed logins, so once a plug refuses the password AMMUI stops trying it until you save a different one. A card that says *Wrong TP-Link password* has a button that goes straight to the login.
* **Check that the server can see broadcasts.** Plugs are found by a broadcast on the local network (UDP ports 9999, 20002 and 5555), so they must be on the same subnet as the server, and the server machine's firewall must allow those replies.
* If a plug's address changes (for example after a router restart), it's picked up again at the next search.

### Heating (tado°)

If you have tado° smart thermostats or radiator valves, the Controls tab shows a **Heating** section with a card for each room in your tado° home. Each card shows:

* the room's temperature now, its humidity, and how hard it's heating
* what it's heating to (or *Off*)
* what happens next: the next scheduled change, or *Until* a time if you've changed it from here
* *Window open* when tado° has spotted an open window, and *Offline* when the room's devices can't be reached

**−** and **+** change what a room is heating to, in half-degree steps from 5° to 25°. **Off** turns its heating off. Both last until the room's next scheduled change. **Resume schedule** puts the room straight back on its tado° schedule.

To set it up, open **Devices** from the menu, go to the **Controls** tab and press **Connect tado°**. tado°'s sign-in page opens: log in there and confirm the code it shows. **Disconnect** on the same tab removes it again. Both tado° generations work: V3+ and tado° X.

Good to know:

* **This goes through tado°'s servers.** tado° has no local control, so unlike the plugs, the heating needs an internet connection and tado°'s service to be up.
* **tado° limits how often it can be asked.** Each account has a daily allowance of requests, which is small without an Auto-Assist subscription. AMMUI spreads it over the day: room temperatures are refreshed every few minutes rather than live, and some requests are kept back for changes you make. The settings show how many requests are left today.
* **Each server needs its own sign-in.** tado° replaces the sign-in every time it's used, so it isn't copied by **Copy Keys From Another Device**: two servers sharing one would sign each other out. If tado° signs a server out, the Controls tab says so and offers to connect again.
* Heating can't be controlled by voice yet.

### Appliances (Bosch Home Connect)

If you have Bosch appliances (or Siemens, Neff, Gaggenau or other Home Connect ones), the Controls tab shows an **Appliances** section with a card for each: dishwashers, ovens, washing machines, dryers, washer-dryers, fridges and freezers, wine coolers, coffee machines, cooker hoods, hobs, cleaning robots, cook processors, warming drawers, and any other kind Home Connect adds. Each card shows:

* whether it's off, ready, running, finished or offline, and any door that's open
* while it's running: the program and its settings (such as *40°C · 1400 rpm*), when it'll be done, how long is left and a progress bar
* for an oven: how hot it is inside, and how long it's been on when there's no timer
* for a cleaning robot: its battery, and whether it's charging
* warnings when the appliance gives them, such as *Salt low* (dishwashers), *i-Dos low* (washing machines), *Clean the filter* (dryers), *Water tank empty* (coffee machines), *Freezer door open* (fridges), *Stuck* (robots), *Clean the grease filter* (hoods) and *Preheated* (ovens)

**On/Off** switches it on or off (an oven goes to standby). When it's on, pick a program and its settings and press **Start**; **Stop** cancels a program that's running or waiting to start, and **Send Home** sends a cleaning robot back to its dock. Every setting the appliance gives for the chosen program is offered, for example:

* **Dishwashers:** start now or in up to 24 hours
* **Ovens:** the temperature, and a timer if you want one
* **Washing machines and dryers:** the temperature, spin speed or how dry, and when it should be done
* **Coffee machines:** the strength, cup size and temperature
* **Hoods:** the fan level

The appliance's own settings are on its card too, and change as soon as you pick them: a fridge's and freezer's temperatures, Super cool, Super freeze, Eco and Holiday modes, and a hood's light are shown straight away; the rest (child lock, kitchen timer, cup warmer, lights and so on) are under **More settings**.

Home Connect only lets an appliance be started remotely after **Remote Start** has been pressed on it, so the card says so until it has been. Hobs and cook processors can only be watched: Home Connect doesn't allow controlling them.

To set it up you need a client id of your own from Home Connect (it's free):

1. Sign up at [developer.home-connect.com](https://developer.home-connect.com) with the same email as your Home Connect app account.
2. Under **Applications**, register a new application with **Device Flow** as its OAuth flow, and copy its **Client ID** (and **Client Secret** if it shows one).
3. Open **Devices** from the menu, go to the **Controls** tab, paste them under **Appliances (Bosch Home Connect)** and press **Connect Home Connect**. Home Connect's sign-in page opens: log in there with your Home Connect app account and confirm the code it shows.

**Disconnect** on the same tab removes it again (the client id is kept, so connecting again only needs the sign-in).

Good to know:

* **This goes through Home Connect's servers**, so it needs an internet connection and Home Connect's service to be up.
* **Changes show up straight away.** AMMUI keeps a connection open to Home Connect, which tells it about every change as it happens, so it stays well within Home Connect's limit of 1000 requests a day.
* The appliances can't be controlled by voice yet.

## Energy

The **Energy** tab shows your electricity and gas use from your smart meter, with a card for each showing today so far and, side by side:

* **The last 7 days** day by day, compared with the 6 weeks before, weekly totals for the last 7 weeks, and this month so far.
* **Last month** day by day, compared with the 6 months before and with the same month a year earlier, monthly totals for the last 12 months, and last month's daily average and busiest day. Each monthly bar has a line across it showing the same month a year earlier, once there are readings from that far back (see [How far back the history goes](#how-far-back-the-history-goes)).

Costs are shown alongside where the Bright account has them. It's read through the free **Bright** app (by Hildebrand), so you need a Bright account linked to your meter first.

To set it up, open Settings and go to the **Controls** tab, enter the email and password of your Bright account under **Smart Meter (Bright)** and connect. The Energy tab is hidden until a login has been entered (as are Petrol and Health until theirs are, in Settings → Integrations). Readings come from your meter via Bright's servers and are usually an hour or two behind; the tab re-reads them every 5 minutes while it's open.

### Your tariff

Each card shows the tariff your supplier has put on your meter: the unit rate (in p/kWh, and p/m³ for gas), the standing charge per day and for the current month, and the date the tariff started. The costs on the Energy tab already include the standing charge. A tariff with more than one rate (such as Economy 7) shows each rate as Rate 1, Rate 2 and so on, since the meter doesn't say which is day and which is night.

### Test a Tariff

Thinking of switching? Press **Test a Tariff** on the Energy tab, type in a new tariff's standing charge and unit rate for electricity and gas, and see straight away whether it would have saved you money. It takes your actual use over the last 12 months and prices it twice, on your current charges and on the new ones, then shows for each fuel:

* the cost of the units, the standing charges and the total for the year, both ways
* the cost per month, both ways
* how much cheaper or dearer the new tariff would be over the year, in pounds and as a percentage

With both fuels filled in, it also shows the two added together, so you can weigh up a dual fuel deal in one go. The boxes start with your current charges, and the results change as you type.

Good to know:

* Both sides use the same 12 months of use, priced at today's charges, so it compares the two tariffs fairly. Since it uses today's charges and not the ones in force at the time, the "current" figure won't match what you actually paid over the year.
* It's based on how much you used, not when, so it can't tell you what a time-of-use tariff (cheaper at night, say) would cost. If your current tariff has more than one rate, it uses the average rate your bills worked out at instead.
* With less than a year of readings (see below), it uses the months there are and says how many.
* Nothing you type is saved, and it doesn't change anything with your supplier.

### How far back the history goes

A smart meter only keeps about 13 months of readings. When you first sign up to Bright, it collects whatever your meter still holds, so your history starts roughly 13 months before you signed up, and nothing before that can be fetched.

Comparing a month with the same month a year earlier needs readings from both months, so the year-earlier lines on the monthly bars (and the comparison under last month's total) may not show at first. After a while, as the history builds up, they start to appear month by month until all 12 bars have one. Nothing needs setting up for this; it happens on its own.

<img src="images/ammui-energy.png" width="600"/>

## Calories

The **Meals** tab can show how many calories, and how much protein, carbohydrate and fat, each item and meal has per person. These are set once on each single item, from the **Items** list or the item builder. An item made of other items then adds up what it's made of, at the amounts it uses.

### Where calories come from

The Calories dialog can look in three places. Pick one with the tabs at the top.

| Tab | What it has | Needs |
| --- | --- | --- |
| **UK foods** (the default) | About 2,850 basic foods with UK names and UK figures, such as *Aubergine, raw*, *Swede, boiled* or *Bacon rashers, back, grilled*. These come from McCance and Widdowson's *Composition of Foods*, the UK's official food tables. | Nothing. It's built into AMMUI and works offline. |
| **UK products** | Packaged products sold in the UK, such as Heinz beans or Warburtons bread, from [Open Food Facts](https://uk.openfoodfacts.org/). It knows the pack size, so *"1 tin"* works without entering a weight. | An internet connection. No key. |
| **USDA** | US foods from [USDA FoodData Central](https://fdc.nal.usda.gov/), including weights for cups, slices and single items. It uses American names (*eggplant*, *zucchini*, *cilantro*). | A free API key (see below). |

The dialog remembers the tab you used last.

#### USDA key (optional)

1. Sign up at [fdc.nal.usda.gov/api-key-signup](https://fdc.nal.usda.gov/api-key-signup). The key arrives by email straight away.
2. Paste it in **Settings → Integrations → USDA FoodData Central API Key** and press Save.

The key allows 1,000 lookups an hour.

### Adding calories to an item

1. In the **Items** list, press **+ kcal** next to a single item (or the calories button in the item builder).
2. AMMUI searches for its name and lists matching foods with their calories per 100 g. Close misspellings are found too (*"brocolli"* finds broccoli). If nothing useful comes up, try another tab or a simpler name (*"chicken breast"* rather than *"skinless chicken fillets"*). For USDA, tick **Include branded products** to search US packaged foods as well.
3. Pick the closest match. This fills in **Calories per 100 g** and the grams of **Protein**, **Carbs**, **Fat** and **Alcohol** per 100 g, plus any weights the source knows: the pack size for a UK product, or a cup, a slice and one medium item for a USDA food.
4. If the item's unit isn't a weight, check the **Weight of 1 …** box (see below). The UK food tables don't list weights for single items, so for *"2 eggs"* or *"1 onion"* enter how much one weighs.
5. Press **Save**. The line underneath shows what the item comes to, e.g. *"1 onion (150 g) ≈ 53 kcal · 1.5 g protein · 12 g carbs · 0.2 g fat per person"*.

You can also skip the search and type the figures per 100 g from a packet label. Protein, carbs, fat and alcohol can be left empty; only calories are needed. Alcohol is grams per 100 g (or 100 ml), not % ABV: a 5% beer has about 4 g. Open Food Facts gives % ABV, and AMMUI converts it. Carbs are *available* carbohydrate, as UK labels give it (fibre isn't included), and USDA figures are adjusted to match. To change an item's calories later, click its calorie figure. **Remove** clears them.

Each item is only looked up once. The result is saved in AMMUI's database, so items show their calories straight away and work without an internet connection.

### How amounts are converted

Calories are worked out from the amount and unit each item made of others uses, so the same item can be measured differently in different ones. An item made of others that's part of another counts as many of it as its amount says (blank is one).

| Unit | How it's converted |
| --- | --- |
| g, kg, oz, lb | Directly by weight |
| cup, tbsp, tsp, ml, l | The food's own weight for that measure if the source lists one. Otherwise it's worked out from another volume it does list, or as if it weighed the same as water |
| No unit ("2" onions) | The weight of one item that you enter, or USDA's medium size where it has one |
| tin, can, packet, pack, jar, bag, box, bottle, pot, tub, carton, pouch, bar | The weight you enter for one. If you haven't entered one, the product's pack size from Open Food Facts |
| Anything else (bunch, pinch, serving…) | The weight you enter for one, in **Weight of 1 …** |

Amounts can be whole numbers, decimals (*0.5* or *0,5*), fractions (*1/2*, *1 1/2*, *½*) or ranges (*2-3* counts as 2.5). A unit typed with no amount, such as *pinch*, counts as one of it.

Each item row shows its calories; hover over the figure for its weight, protein, carbs and fat. **? kcal** means AMMUI doesn't know the weight of that unit yet; click it to enter the weight. In the item builder, an item made of others shows its total, e.g. *"About 650 kcal · 32 g protein · 70 g carbs · 21 g fat per person"*, with UK alcohol units added when any of its items has alcohol (one unit is 8 g), and how many items aren't counted yet. Hover over the total to see which ones those are, and which counted items have no protein, carbs or fat.

Items given calories before AMMUI kept protein, carbs, fat and alcohol get them filled in automatically when the server starts, from the food they were looked up from. That needs an internet connection for UK products and USDA foods (and the USDA key for those). Calories that were typed in aren't changed.

### Good to know

* Figures are estimates. Food tables give averages, products change their recipes, and the weight of "one onion" or "a cup of rice" varies, so treat totals as a rough guide.
* Open Food Facts figures are typed in from labels by its users. AMMUI catches the common slip of entering kJ where kcal should be, but check a figure against the packet if it looks odd.
* The USDA key is copied along with the other keys by **Settings → Integrations → Copy Keys From Another Device**.
* The UK food tables are © Crown copyright: Public Health England (2021), *McCance and Widdowson's The Composition of Foods Integrated Dataset*. They contain public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). The copy built into AMMUI is made from the published spreadsheet by `scripts/build-cofid.py`, which can be re-run when a new edition comes out. Open Food Facts data is available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

## Games

The **Games** tab has two daily games: **Daily Word** and **Linkword**. Switch between them at the top of the tab, which remembers the one played last.

### Daily Word

Guess the five-letter word in six tries. After each guess the tiles turn green for a letter in the right place, amber for a letter that's in the word but somewhere else, and grey for a letter that isn't in it. The on-screen keyboard keeps track of the letters you've tried, or you can type on a keyboard.

* **A new word every day, the same for everyone.** The word changes at midnight, and every device picks the same one for the same day without needing to talk to the server or each other, so the family can compare how they got on.
* **UK English.** Words come from the British English lists of [SCOWL](http://wordlist.aspell.net/) (the word lists behind many spell checkers), so British spellings such as *odour* and *kerb* are accepted and American ones such as *color* aren't. The daily word is always a fairly common word, with plurals and past tenses such as *cakes* and *baked* left out. Guesses can be any word from a much larger list. The lists are downloaded the first time the tab is opened (about 1.3 MB) and kept by the browser after that.
* **Players.** Add the people who play in **Server Settings** → **Family** (the same people meals are planned for). Pick who's playing at the top of the tab before starting; each device remembers who played on it last. Each player's game and stats (games played, win rate, current and best streak) are kept on the server, so they're the same on every device, and a day's word can only be played once per player.
* **No spoilers.** When a game is finished the letters are cleared, leaving just the coloured tiles, so others can see how it went without seeing the word.

### Linkword

A grid of letters joined by links. Find the words by tracing along the links from letter to letter: drag across the letters, or tap them one after another and tap the last one again to enter the word. Words have four letters or more, and a letter can't be used twice in one word.

* **Links fade as you go.** Once every word that uses a link has been found, the link fades away, and so does a letter with no links left. What's still showing is what's left to find.
* **The longest word gets a star.** Each puzzle is built around one long word (seven letters or more), marked ★ in the list of words. The list shows how many words of each length there are and the ones found so far.
* **A new puzzle every day, the same for everyone.** Like Daily Word, every device makes the same puzzle for the same day. The puzzle's words are the commonest ones from the same UK English lists that can be traced, between 12 and 30 of them. Plurals and past tenses of another word (*roles*, *stories*, *shined*, *rested*) are left out, so a puzzle isn't padded with near repeats.
* **Bonus words.** Any other real word you trace (from the same larger list Daily Word accepts guesses from) is a bonus word. Bonus words don't count towards finishing, but they're kept, listed under the puzzle's words and shown as +N in everyone's progress.
* **Players and progress.** Pick who's playing the same way as Daily Word. The words each player has found are kept on the server, so they can carry on from another device. Their stats (days played and finished, current and best streak of finished puzzles) are kept too.
* **No spoilers.** Everyone's progress today shows as a count and a bar, with a star once they've found the longest word, including players on servers linked by the Peer Link.

Removing a family member also deletes their games and stats, and takes them off planned meals.

## Secure Access (HTTPS)

AMMUI serves the app over HTTPS on port **443**, e.g. `https://192.168.0.2/`. Opening the page over plain HTTP (port 80) redirects there automatically. If another program had either port, the installer chose another and said so (such as `https://192.168.0.2:3443/`). Change them in Settings > Secure Access.

The HTTP port still runs plain HTTP in the background and must stay open. Players (DLNA, Sonos, AirPlay) and AMMUI's own DLNA server fetch music, album art and device descriptions from it, and they can't use HTTPS with a self-made certificate. If the server machine has a firewall, allow both ports.

### The certificate

There's no public certificate for an address on your home network, so AMMUI makes its own on first start and keeps it in the `certs` folder next to the database:

* `ca.crt` / `ca.key`: AMMUI's own certificate authority, valid for 10 years.
* `server.crt` / `server.key`: the certificate the server uses. It covers `localhost`, the machine's name, `name.local` and every network address of the machine. It is renewed automatically at startup when an address changes or it's close to expiring.

The `certs` folder holds private keys, so it isn't committed to git. Delete it and restart to start over with a new certificate.

### Getting rid of the browser warning

Until a device trusts AMMUI's certificate, browsers show a "connection is not private" warning. You can click through it (Advanced → Proceed) and everything, including voice commands, works. To remove the warning for good, go to **Settings → General → Secure Access (HTTPS)**, press **Download Certificate** on each device, and install it as a trusted root certificate:

* **Windows**: press **Install on this PC** instead, open the downloaded `trust-ammui.cmd` and choose *Yes* in the Windows security warning (if SmartScreen appears, choose More info → Run anyway). Restart the browser. Or install it by hand: open the downloaded certificate → Install Certificate → Local Machine → "Place all certificates in the following store" → **Trusted Root Certification Authorities**. Restart the browser.
* **Android**: Settings → Security → Encryption & credentials → Install a certificate → **CA certificate**, and choose the downloaded file.
* **iPhone / iPad**: in Safari, press **Install on this iPhone / iPad** and allow the profile, install it under Settings → General → VPN & Device Management, then turn it on under Settings → General → About → **Certificate Trust Settings**.
* **macOS**: press **Install on this Mac** instead, open the downloaded `ammui.mobileconfig`, then in System Settings search for **Profiles**, double-click AMMUI and choose Install. Or by hand: open the certificate in Keychain Access, then double-click "AMMUI Local CA" and set **Trust → When using this certificate** to Always Trust.

Each device only needs this once: when the server certificate is renewed it's signed by the same authority, so it stays trusted.

## Build your own Media Hub

You need a machine for the server and one or more machines to run the UI. They can be the same machine or different ones.

The server will store your media files so will need a lot of disk space. It can also transcode video when sending it to the UI so the more power it has, the better. It needs to be available when you need it so if you have a box that's on all day, a linux box or similar, that would be ideal.

The UI ideally needs a nice big touchscreen. A 10inch or more tablet/Ipad, a raspberry pi with an external touchscreen monitor.

Both in the same machine: An All-in-one touchscreen PC, an MS Surface, etc.

## Managing your music library

Your local library lives in the `local/music` folder on the server, organised as `Artist/Album/Track`. Everything is served over DLNA, so folder names and file tags both matter: players show the tags, while the folders decide where a track sits. Most of the tools below exist to keep those two in agreement.

Browse the local server in **Music** mode to see the commands. Most of them are on the local server only.

### Getting music in

* **Upload** (toolbar): choose **Files…** to pick one or more files, or **Folder…** to add a whole folder of music, photos or videos. Music is filed into `Artist/Album/Title` using the file's tags, falling back to `Unknown Artist` / `Unknown Album` when tags are missing. Supported: mp3, flac, m4a, aac, wav, ogg and opus. Photos and videos are filed into `Year/Month` if a date can be determined from the file. Files that are already there are skipped; a different photo or video that only shares a name with one there (from another phone, say) is kept as well, as `IMG_1234_1`.
* **Upload → Google Photos…**: brings in a Google Photos library from a [Google Takeout](https://takeout.google.com/settings/takeout/custom/photos) export (Google doesn't let apps read a library directly). Export Google Photos as **.zip**, download every zip, then choose them all together without unpacking them. Photos and videos are filed into `Year/Month`; a photo that's in several albums is imported once, and ones already in the library are skipped. A JPEG with no date or location of its own gets the ones Google Photos has. Photos in the bin or the Locked Folder are left out, and albums and favourites aren't carried over. A photo edited in Google Photos comes in as both the original and the edited copy. The server needs free disk space of about twice the size of the zips while it runs.
* **Upload → iPhone…** (or Settings → File Sync): copies the photos and videos from an iPhone or iPad plugged into the computer AMMUI runs on. Press **Install** there once: it adds the [libimobiledevice](https://libimobiledevice.org) tools (a [Windows build](https://github.com/jrjr/libimobiledevice-windows), in `iphone-tools` in the AMMUI folder) and, on Windows, Apple's own USB driver, for which Windows asks permission on that computer's screen. Windows' own iPhone photo import isn't used. After that, plugging in an iPhone is enough: the first time, unlock it and tap **Trust**. A window opens on that computer's screen with the progress, time left and any warnings or errors; hiding it doesn't stop the import, and other devices can open it from **Upload → iPhone…**. Only new photos are copied each time, an import that's interrupted carries on the next time, and nothing on the phone is changed or deleted. Any iPhone that trusts the computer is imported, so untick **Import when an iPhone is plugged in** if others charge theirs there, and the window asks first instead. Photos in the phone's Recently Deleted album are left out, and so are those in its Hidden album (each has a tick box to change that); deleting a photo from the phone later doesn't remove it from the library, and one deleted from the library isn't imported again. They're filed in the library's `pictures/Year/Month` folders, and videos in `videos/Year/Month`. HEIC photos are kept as they are, and shown as JPEG copies, which needs ffmpeg 7.1 or newer. Photos that reached the phone through iCloud Photos, from an earlier iPhone say, are copied too if they're stored on it. Those only in iCloud (**Optimise iPhone Storage** in the phone's Photos settings) aren't on the phone and can't be copied: the window says how many there are, and choosing **Download and Keep Originals** there brings them onto the phone, edited photos come in as the original, and ProRAW (`.dng`) files are left out. On Linux it needs libimobiledevice 1.4 or newer.
* **Download** (row menu, on a track or folder from another media server): copies it into the local library. Folders download in the background with a progress window, and files that already exist are skipped.
* **Save to This Computer** (row menu, on a track or folder in the local library): downloads it through the browser to the computer you're using. A track comes as its file; a folder comes as a zip of everything in it, subfolders included.

### Folder menu (the ☰ button on each row)

| Command | What it does |
|---|---|
| **Build Album** | Gathers scattered tracks that share an album title (for example a compilation split across artist folders), lets you tick which ones to include and choose the artist folder (`Various Artists` or one of the existing artists, or your own name), then moves them into one album folder. |
| **Rename** | Renames the folder. If a folder with that name already exists you're asked whether to merge into it. |
| **Merge Into** | Moves everything in this folder into another folder alongside it (pick from the suggestions or type a new name), for example to combine `The Beatles` and `Beatles`. |
| **Reimport (Move to ID3 Tag Locations)** | Moves every track in the folder to `Artist/Album` folders that match its own tags, as a fresh import would. Exact duplicates are removed, and a different file already at the destination is left alone and reported as a failure. Empty folders left behind are cleaned up. |
| **Identify ID3 Tags from Filename** | For files with missing or generic tags (blank, "Unknown", "Track"), guesses artist and title from the file name and confirms the guess against Discogs before writing the tags. Files that already have tags are untouched. Needs a Discogs token in Settings. |
| **Tag All Tracks...** | Adds a tag (the kind set in a track's ⓘ panel, such as *fav* or *party*) to every track in the folder and the folders inside it, or **Remove From All** takes it off them all. Existing tags pick from a list as you type. These tags are AMMUI's own: nothing is written into the files. |
| **Sync ID3 Tags** | Writes the folder names into the files: the album folder becomes the Album tag and the artist folder becomes the Artist tag, for every audio file inside. Use it after you've renamed or merged folders. This is the opposite direction to Reimport. |
| **Delete** | Permanently deletes the file or folder from the library. There is no recycle bin for music. |
| **Download** | Only appears for other servers' content (see above). |
| **Save to This Computer** | Only appears for the local library: downloads the folder to the computer you're using as a zip (see above). |

On a single track the menu also offers **Sync ID3 Tags**, **Delete**, and, when the file's folder doesn't match its tags, **Move to ID3 Tag Location** (moves just that file, as Reimport does for a folder).

### File information panel (the ⓘ button on a track)

The ⓘ button turns red and pulses when a track's `Artist/Album` folders disagree with its tags, which is the cue to fix one or the other. The panel shows the file's metadata and, for local files, lets you edit it:

* **Title, Artist, Album Artist, Album, Year**: edit a field and press **Save** to write it into the file.
* **All** (next to Artist, Album Artist and Album): copies that value to every track in the same folder.
* **Identify with AcoustID**: fingerprints the audio and looks it up on AcoustID. On a confident match it fills in Title/Artist/Album/Year, highlighted for you to review before saving. Nothing is written until you press Save. Needs an AcoustID key in Settings and `fpcalc` installed.
* **Tags / favourite**: label a track with your own tags, which can then be played from the Play Tag button. Favourite is a reserved tag.

### A typical clean-up

1. **Upload** or copy the new music in.
2. On folders with untagged tracks, run **Identify ID3 Tags from Filename**, or open a track's ⓘ and **Identify with AcoustID**.
3. Run **Reimport** on the folder so tracks land in the right `Artist/Album` folders.
4. Use **Build Album** for compilations, and **Rename** / **Merge Into** to tidy near-duplicate artist folders.
5. Run **Sync ID3 Tags** on anything you renamed or merged so the files match their folders.
6. Check the red ⓘ buttons for anything that still disagrees, and fix the album art.
7. **Back Up Now** to keep a backup (tags are included).


### Album art

Art is looked up in this order: a `folder.jpg`, `cover.jpg`, `folder.png`, `cover.png`, `album.jpg` or `artwork.jpg` in the same folder, then a picture embedded in the file, then an automatic Discogs search by artist and album (needs a Discogs token in Settings). If a track still has no art, or the wrong one, use the **Retry album art** button (the picture icon just left of the close button on the slideshow's music bar) to search Discogs by artist and album yourself and pick a replacement.

### Menu and settings commands

* **Set Home** (top of the browser, ☰): remember this folder as the starting point for Music browsing. It also sets where **Build Album** puts new albums.
* **Logs** (logo menu): see what a command did and why it failed, filtered by type (for example `IDENTIFY`, `TAGS`, `UPLOAD`).
* **Playback Stats** (logo menu): your 100 most played tracks, and the 100 albums with the most track plays (every play of a track counts towards its album). The lists scroll.
* **Server Settings → General → Local Library**: file counts and sizes for what is stored on the server.
* **Server Settings → Integrations**: the Discogs token (album art and filename identification), AcoustID key (audio fingerprinting), YouTube key.
* **Server Settings → Backup**: back up to, and restore from, an S3 bucket. See [Backup and restore](#backup-and-restore).
* **Server Settings → Updates**: AMMUI checks GitHub for a new version as it starts and then once a day, and shows a badge in the menu when one is available. With **Update automatically on startup** on (the default), an update found as it starts is installed straight away and the server restarts onto it before opening the browser. It leaves the update for **Update & Restart** if the app folder has uncommitted changes or the channel was just changed, and starts as normal if GitHub can't be reached within 20 seconds.

### Backup and restore

**Server Settings → Backup** works with any S3 compatible bucket (AWS, Wasabi, Backblaze, Cloudflare R2...).

1. **S3 Connection**: enter the endpoint, region, bucket, access key and secret key, then press **Test Connection**. The test lists the bucket, then writes and removes a small test file, and tells you what will work:
   * green: backup and restore both work.
   * amber: the keys are read-only (restore works, backups will fail), or they can't delete (the "delete files no longer on this server" option won't work, and the test file is left behind).
   * red: what's wrong, such as an unknown access key, wrong secret key, missing bucket, wrong region or unreachable endpoint.

   The Backup and Restore sections appear once the test passes. Changing any connection detail hides them again until it's re-tested.
2. **Backup**: **Back Up Now** copies the local music, photos and videos into a folder in the bucket named after this server, along with a copy of the app's data (in `_ammui/ammui.db` there), which is sent every time. Tick **Back up automatically every day** to run it daily. Deleted photos and .DS_Store-type housekeeping files are left out, and a file whose size has changed is uploaded again.
   * **Delete files from the bucket that are no longer on this server**: off by default, so the bucket keeps everything ever backed up. When on, each backup also removes anything in this server's folder of the bucket that has been deleted, moved or renamed locally. If more than the set percentage (default 10%) would be removed, nothing is deleted and the log says why, which protects the backup if the library drive is missing or emptied. Turning on versioning in the bucket lets you recover anything deleted by mistake.
3. **Restore**: lists the folders in the bucket (one per server that has backed up to it). Pick one to see what's in it, all ticked, and untick anything you don't want:
   * **Files**: each library folder (Music, Photos, Videos), with how many files and how big. Files already here with the same size are skipped, so an interrupted restore can simply be run again. A local file with a different size is replaced.
   * **Data**: **Calendar, meals and items** (with the meal plan, shopping list, family and their games), **Tags and photos** (tags, favourites, photo rotations, deleted photos, the people known for face tagging), **Settings**, **Play history** and **Saved lookups** (album art, lyrics and YouTube matches already found). Each one ticked replaces what's here. This server keeps its own name and S3 connection, and the device list and library index are rebuilt rather than restored. A folder backed up before data was included has no Data section.

   * **Carry on as that server** (off by default): this server takes the old one's name, so from then on it backs up into the same folder, carrying on from the backup it was restored from rather than starting a new one.

   The files come first, then the data, and the app restarts to load the data (the page reloads by itself). This is how to move everything to a new machine: stop the old one backing up, install the new one, set up the connection, then restore the old server's folder with everything ticked, including **Carry on as that server**. Leave that unticked to copy a server instead, giving the copy its own name and folder (two servers with one name would back up over each other). If **Delete files from the bucket that are no longer on this server** is on, restore all the files before the next backup, or ones left behind are deleted from the bucket. The HTTPS certificate isn't restored: the new machine makes its own, so phones and tablets need to trust it again (see [Secure Access (HTTPS)](#secure-access-https)).

The status box underneath shows progress for both. **View Log** shows the result of the last backup or restore, with counts for each folder.

### Logs

Open the logo menu and choose **Logs** to see the discovered devices (IP address table) and a live log of the server and browser. Use the type dropdown above the log window to show a single log type, such as `YOUTUBE`, `IDENTIFY`, `DEVICES` or `DEBUG` (DEBUG is hidden from the default "All types" view because it is noisy). Log lines are given a type from their `[TAG]` prefix; untagged messages are grouped by keyword. The server keeps the last 1000 lines and the browser the last 500.

The server also writes its log to `logs/ammui.log` in the AMMUI folder, so there's a record even if the server crashes or is restarted. Each start and exit is marked with a `---- Server starting ----` / `---- Server exiting ----` line; a start with no exit before it means the server stopped unexpectedly. When the file reaches 5 MB it's renamed to `ammui.log.1` (older ones move up to `.2` … `.5`, and the oldest is deleted), so the logs never take more than about 30 MB.

## How music video matching works

This describes what happens behind the Video button (see [Music Videos](#music-videos) for what the button shows).

**Requires a YouTube API key** in Settings → Integrations. All lookups use the YouTube Data API. Without a key no searching happens, so tracks that haven't already been matched show no Video button.

### How a video is found
1. The local database is checked first. Matches are remembered, so a folder you have opened before costs nothing.
2. Otherwise the artist's YouTube channel is located once (a channel called "... - Topic" is skipped, as it only holds audio). Its uploads are read 50 at a time, just until the track turns up, and every page is stored so other albums by the artist match without more API calls.
3. If the only match on that channel is a live, audio or lyric cut, the rest of the channel is read to look for a better one.
4. If the artist's channel has no proper video, YouTube is searched for the track and a result is used only if its title says "Official Video" (or "Official Music Video"), it is the right song and it isn't a lyric, audio or live cut. That is marked with a half star. If nothing qualifies, the live/audio/lyric match from step 3 is used unstarred, or the track is marked "No video".

### Fixing a wrong or missing video
* Open the track's File Information and choose "Find video on YouTube" to pick from the search results. Your choice is saved and gets a half star.
* In the Database Stats dialog (menu), the YouTube section has a **Re-match non-official videos** button. It forgets every matched video that has no star, so they are looked up again the next time you browse (stored channel uploads are reused, but a track that needs the "Official Video" search uses quota as described below). Starred videos, including ones you picked by hand, are kept.

### Quota and limits
* A channel search or a whole-of-YouTube search costs 100 of YouTube's 10,000 daily quota units; reading a page of uploads costs only a unit or two. Channel searches are capped at 60 a day and the "Official Video" searches at 30 a day, so a large library may take a few days to fill in. Tracks that hit a cap stay dashed and are retried later.
* If YouTube reports its quota is used up, automatic lookups pause for an hour.

## ⚙️ Built With

*   **Node.js & Express** - Backend server
*   **node-ssdp** - UPnP/DLNA discovery
*   **sonos** - Sonos device support
*   **node-forge** - HTTPS certificate generation
*   **mpv** (optional, separate program) - Playing on speakers connected to the server
*   **Vanilla JS & CSS3** - Frontend interface

## Tested with

### Sonos:
* Sonos Play 5 Gen 1
* Sonos Play 3 Gen 1
* Sonos Beam Gen 1

### Airplay:
* Logitech UE Wireless Air Speaker S-00118

### DLNA Clients:
* Linux upmpdcli

### DLNA Servers:
* ReadyDLNA/MiniDLNA
* Subsonic
* JRiver Media Center (Windows)
* Windows Media Player

## 📄 License

This project is licensed under the MIT License.

The Tapo smart plug login (`lib/smart-home/tpap.js`, `lib/smart-home/p256.js`) is ported from [tapo](https://github.com/mihai-dinculescu/tapo) by Mihai Dinculescu, also MIT licensed. Its copyright notice is included in [LICENSE](LICENSE).

Maps are drawn with [Leaflet](https://leafletjs.com) 1.9.4, included in `public/vendor/leaflet` under the BSD 2-Clause License. The map images come from OpenStreetMap, so the device showing a map needs to be able to reach `tile.openstreetmap.org`.

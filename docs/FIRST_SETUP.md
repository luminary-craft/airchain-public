# Setting up Airchain for the first time

Prefer to watch? [The setup video](airchain-setup.mp4) shows the same steps in about three minutes, with text on screen and no sound.

There is no setup wizard, so this page walks you through it. Plan on about 15 minutes for your first show. Each show after that goes faster.

Set it up on a spare computer first, with a test folder instead of your real automation folder, and move it over once you like what comes out.

## Before you start

You need:

- A 64-bit Windows 10 or 11 computer that stays on
- One recent file from a show you carry
- The folder your automation system imports from, or a test folder for now

## 1. Install

1. Run `Airchain-Setup.exe`.
2. If Windows says it protected your PC, choose **More info**, then **Run anyway**. The installer isn't signed, so Windows doesn't recognize it.
3. Open Airchain. It starts on the **To Do** screen, which stays empty until you add a show.

Closing the window doesn't stop Airchain. It keeps working from the icon near the clock. To stop it, right-click that icon and choose **Quit**.

## 2. Add your first show

1. Open **Profiles** and choose **Create First Profile**. A profile is one show.
2. Enter a **Profile Name**, the **Show Name (Full)** and a short **Show Prefix/Code**, such as MT for Morning Talk. Give every show its own code, because Airchain uses it to name the files it's holding.

## 3. Tell it where the files arrive (Source tab)

**If the files land in a folder on your computer or network:**

1. Set **Source Type** to **Local/Network Folder**.
2. Choose **Browse** and pick one recent file from the show. Airchain fills in the folder and works out the file name pattern, including the date.

**If you download the files from the show's server:**

1. Set **Source Type** to **FTP Server** or **SFTP Server**, whichever the show gave you.
2. Enter the username, password and address they gave you.
3. Choose **Browse**, go to the show's folder, and click one recent file.
4. Under **Polling Schedule**, choose how often to check. Hourly is a good start.

Then, for both:

1. Look at **Match Preview**. This show's files should have a check mark. If the wrong files are checked, fix the blocks under **Your Pattern** and choose **Generate Pattern**.
2. Under **Profile Mode**, pick **Scheduled Watch** (**Scheduled** for a server) for a show with a new file each day or week. Pick **Continuously Updated** for a file that keeps being replaced until airtime.

## 4. Set the sound (Audio tab)

Only **Normalize** is on to begin with, at -16 LUFS. If your station uses a different loudness, enter it in **Target LUFS**. For example, -23 is the European broadcast standard. You can leave the rest off.

## 5. Say when it airs (Sched & Release tab)

1. Turn on **Enable Schedule & Release System**.
2. Pick the days the show airs and its **Airtime**.
3. Under **Automation Delivery**, choose how many hours before airtime the file should arrive. Until then, Airchain holds it.
4. Read **Delivery Preview** at the bottom. It says in plain words when the next file will be delivered.

If the show dates its files a day before or after they air, set that under **File Date**.

## 6. Name the file (Metadata tab)

1. Set **Release Filename** to the exact name your automation system expects. It starts as the show name and air date. Drag in blocks such as the year, month and day where the name changes. Airchain adds `.wav` or `.mp3` for you.
2. Fill in **Title**, **Artist/Station** and **Cut ID** if your system reads them.
3. Check **Live Metadata Preview** at the bottom.

## 7. Choose where it goes (Export tab)

1. Choose **Browse** and pick your test folder, or the folder your automation system imports from.
2. Leave **Format** on **WAV** unless your system needs something else. Only WAV files carry the title, cut and date details.
3. Choose **Create Profile** at the top.

## 8. Test it

1. Put a file for an upcoming air date in the show's folder, or wait for the next check of the server. You can also choose **Run Now** on the **Profiles** screen.
2. Open **History**. The file should say **Processed**.
3. Open **To Do**. The air date shows the file as held until its delivery time, then released.
4. When it's released, look in your export folder and play the file.

The **Calendar** marks air days from before you set the show up as missed. That's normal.

## 9. Before you rely on it

Open **Settings** and turn on:

- **Start Airchain when Windows starts**, so it comes back after a restart
- **Keep this computer awake**, so deliveries don't stop
- **Email notifications**, if you want to hear about a missed delivery or an error

Run Airchain on one computer only. Two copies watching the same shows would both deliver every file.

## Weather, if you want it

The weather recorder writes a script from the National Weather Service forecast for you to read, so it covers the United States only. Open **Weather**, then **Open Settings**, and set your location, a contact email (the National Weather Service requires one) and a delivery folder. Skip this if you don't record weather.

## More help

The [user guide](USER_GUIDE.md) covers the other screens, including promos and the experimental reports. [Moving to a dedicated machine](DEPLOYMENT.md) covers running it unattended.

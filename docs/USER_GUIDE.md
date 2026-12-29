# Airchain User Guide

Welcome to Airchain - your automated radio content processing solution.

## Overview

Airchain automates the "last mile" of content delivery for radio stations by:

- **Monitoring** watch folders and FTP servers for new audio files
- **Processing** audio with normalization, compression, EQ, and trimming
- **Injecting** broadcast-standard metadata (BWF/CART chunks)
- **Delivering** files to your Radio Automation System

---

## Getting Started

### 1. Create a Profile

1. Click **Profiles** in the sidebar
2. Click **+ New Profile**
3. Enter a name for the show (e.g., "Morning News")

### 2. Configure Source

Choose where files come from:

**Local/Network Folder:**
- Click **Browse** to select the folder
- Files will be automatically detected when added

**FTP/SFTP Server:**
- Enter the server URL (e.g., `sftp://ftp.example.com/shows`)
- Enter credentials
- Set a polling schedule (e.g., every 15 minutes)

### 3. Configure Audio Processing

Toggle and reorder processing modules:

| Module | Purpose |
|--------|---------|
| **Trim** | Remove silence or unwanted audio from start/end |
| **EQ** | Shape the tone (boost/cut frequencies) |
| **Compressor** | Reduce dynamic range for consistent levels |
| **Normalize** | Set target loudness (LUFS) |

**Recommended settings for broadcast:**
- Target LUFS: -24 (US) or -23 (EBU)
- True Peak: -1.5 dB
- Compression: 4:1 ratio, -20 dB threshold

### 4. Configure Metadata

Set up filename parsing to extract dates:

**Example:** For file `NewsUpdate_250119.mp3`:
- Pattern: `NewsUpdate_(\d{2})(\d{2})(\d{2})`
- Title template: `News Update 20$1-$2-$3`

Fill in BWF/CART fields:
- **Title**: Show name
- **Artist**: Station identifier
- **Cut ID**: Unique identifier for automation
- **Category**: Automation category (e.g., "NEWS", "LONG")
- **Out Cue**: Last words of the audio

### 5. Configure Export

- Select the destination folder (your RAS import folder)
- Choose format: **WAV** (recommended) or MP3

### 6. Enable Promo Handling (Optional)

If shows include promotional cuts:
- Enable promo detection
- Set the promo suffix (e.g., `_PROMO`)
- Optionally override processing settings (promos are often louder)

---

## Dashboard

The dashboard shows:

- **Active Profiles**: Number of profiles currently processing
- **Engine Status**: Running or Paused
- **Queue Length**: Files waiting to be processed
- **Recent Jobs**: Last 10 processed files

### Engine Controls

- **Pause/Resume**: Stop processing without stopping file detection
- **View All Profiles**: Jump to profile list

---

## Calendar

View delivery history:

1. Select a profile from the dropdown
2. Navigate months with the arrows
3. Green indicators = completed jobs
4. Red indicators = failed jobs

---

## Reports and Music Library (experimental)

These two screens haven't been fully tested. Check every report against your own logs before you send it to anyone.

**Reports** makes proof-of-airing reports and billing invoices from your automation system's logs. It reads iMediaTouch logs only.

1. Under **Log Source**, choose **Browse**, pick your log folder, then choose **Import Now**
2. Pick a **Report Type**, a **Profile** and the dates. For a **Billing Invoice**, also set the **Billing Model** and the amount, or the total will be $0.00
3. Choose **Generate Preview** and check the totals
4. Choose **Generate Report**

**Known problem:** invoice numbers start over when Airchain restarts, so a new invoice can reuse an old number and replace the earlier PDF. Move each invoice out of the **Bridge Reports** folder in Documents before you make another.

**Music Library** stores the details of your music, such as composer and publisher. Airchain doesn't make licensing reports from it yet. Choose **Import CSV**, check which column goes with which detail, then import.

---

## Weather Location & Alert Coverage

Weather → **Settings → Location** sets two separate things.

### Forecast point

The forecast itself comes from a single NWS gridpoint — NWS only publishes
structured numbers (temperature, precipitation chance, wind) per grid cell; its
area-wide products are prose, which the script rules cannot read. Set the point
by clicking **Set forecast point** and clicking the map, or switch to
**Coordinates** and type them. Both do the same thing and stay in sync.

Use Coordinates mode if map tiles are blocked on your network, or if you have
exact coordinates to enter. The map is not required.

### Alert coverage (counties)

Alerts are not limited to a point. Click **Add/remove counties**, then click each
county your signal reaches — they shade in and appear as chips below the map.
Remove one with its **×**.

This matters on air: with a single point, a warning in the next county over
never reaches the script, even though those listeners are in your coverage area.

- If an alert covers **every** county you selected, the script reads it as
  before: *"A Flood Warning is in effect until 8 PM this evening."*
- If it covers **only some**, the script names them: *"…in effect for Blue Earth
  and Nicollet counties until 8 PM this evening."*
- One warning spanning several counties is read as one sentence, not repeated.

Leaving the county list empty keeps the old point-only behavior.

### Spoken area word

**NWS zone names are not all counties.** Louisiana has parishes, Alaska
boroughs, Puerto Rico municipios, and Hawaii's zone reads "Oahu in Honolulu".
The **Spoken area word** field controls the word after the list, and defaults
correctly for your state. **Clear it to read a bare list** — the right choice for
territories, Hawaii, or coverage spanning two states where no single word fits.

The preview under the field shows the exact sentence that will air. Check it
after changing counties.

### Coverage limits

NWS serves the United States and its territories only. Puerto Rico, Guam, the
US Virgin Islands, Hawaii and Alaska all work normally. American Samoa has
alerts but no forecast grid, so the forecast script cannot be built there. Any
location outside NWS gets a clear message rather than a silent failure.

---

## System Tray

Airchain runs in the background:

- **Close Window**: App continues running (minimizes to tray)
- **Tray Icon**: Right-click for quick actions
- **Quit**: Fully exit the application

---

## Troubleshooting

### Files not being detected

1. Check the file pattern (regex) matches your filenames
2. Verify the watch folder path exists
3. Check the profile is set to **Active**

### Processing fails

1. Check the error message in job history
2. Verify export path exists and is writable
3. Ensure FFmpeg is installed (bundled with app)

### Metadata not appearing in automation

1. Confirm you're using WAV format (MP3 doesn't support CART chunks)
2. Verify your automation system supports BWF/CART
3. Check the category ID matches your system's categories

### FTP not downloading

1. Verify credentials are correct
2. Test the URL in a browser or FTP client
3. Check the polling schedule is set
4. Review download history for errors

---

## Support

For technical documentation, see:
- [Setup Guide](./SETUP.md)
- [IPC API Reference](./IPC_API.md)
- [Database Schema](./DATABASE_SCHEMA.md)

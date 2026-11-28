# BOAT 26 favourites vote

A voting page for picking designs for Tiny Tapeout's Best Of All Time chip.
The page is hosted on GitHub Pages, and the ballots are stored in a Google Sheet
through a small Apps Script. Voters don't need an account: each one gets a private link.

- Pick up to 10 designs and rank them. Rank 1 scores 10 points and rank 10 scores 1.
- Designs are taken in points order until the tile budget is full. A design that
  doesn't fit is skipped and the next one is tried. Ties go to the design more
  people picked, then to the smaller one.

| File | What it is |
|---|---|
| `index.html` | The voting page |
| `candidates.json` | The designs on the ballot |
| `config.js` | The address of your Apps Script (you fill this in) |
| `apps-script/Code.gs` | The script that goes in the Google Sheet |

Nothing secret is stored in this repo, so it can be public. The admin key and
voter links live in the Google Sheet's script.

## Setup (about 10 minutes)

### 1. The Google Sheet

1. Create a new Google Sheet, for example "BOAT 26 votes".
2. Choose **Extensions → Apps Script**.
3. Delete what's in `Code.gs` and paste in the contents of `apps-script/Code.gs`. Save.
4. In the function menu at the top, pick **setup** and click **Run**. Google asks
   you to authorise the script. Allow it. (If you see "Google hasn't verified this
   app", choose Advanced, then Go to the project.)
5. Open **Execution log**. It shows your **admin key**. Keep it private.
6. Click **Deploy → New deployment**. Choose the type **Web app** and set:
   - Execute as: **Me**
   - Who has access: **Anyone**
7. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

### 2. The page

1. Put the web app URL in `config.js`:
   ```js
   window.BOAT_API = "https://script.google.com/macros/s/…/exec";
   ```
2. Push the repo to GitHub, then go to **Settings → Pages**, choose
   **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
3. After a minute the site is live at `https://<user>.github.io/<repo>/`.

### 3. Optional: check picks against the published list

In Apps Script, open **Project Settings → Script properties** and add
`CANDIDATES_URL` = `https://<user>.github.io/<repo>/candidates.json`.
The script then rejects any pick that isn't on the published list.

## Running the vote

Open `https://<user>.github.io/<repo>/?admin=<your admin key>`. The page remembers
the key in that browser and removes it from the address bar.

- **Voters**: on Run the vote, add each person by name and send them their link
  privately. Anyone holding a link can vote as that person. Removing a voter
  deletes their ballot too.
- **Go / no-go**: a no-go design disappears from the ballot and isn't counted.
- **Accept ballots**: untick this to close voting.
- **Share results with voters**: shows the live totals to everyone with the site
  address, but not who voted for what.
- **The Sheet**: every voter is a row in the Voters tab, with their ranked picks
  in the rank columns. Don't edit the token or picks columns by hand.

## Changing the ballot

Edit `candidates.json` and push. Each design has an `id` (don't change it once
people have voted), `cat` (`demo`, `game`, `digital` or `analog`), `name`, `by`,
`tiles`, `why`, an optional `flag` note, and links in `chips`, `github` and `project`.

## Changing the script

If you edit `Code.gs`, deploy again with **Deploy → Manage deployments → Edit →
Version: New version**. This keeps the same web app URL. A brand new deployment
gets a new URL, which would then need to go in `config.js`.

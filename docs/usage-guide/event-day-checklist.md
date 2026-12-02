# Event-day checklist

What the scouting lead and the admins do for an event, in order. Each item links to the part of
this guide that explains it. Copy this page into a GitHub issue or a shared document before
each event, and tick items off as you go.

## The week before

- [ ] A mentor checks the server: `npm run deploy:check -- https://<SPOT's address>`, or the
      **Settings** page: every secret set, the **Database** and **The Blue Alliance**
      answering, and nothing wrong with the season's configuration.
      [Settings](running-an-event.md#settings)
- [ ] Make the event with **New event** and its TBA key. Check that the admin page shows its
      schedule, or type it on the **Match schedule** page if TBA doesn't have one yet.
      [The event](running-an-event.md#the-event), [The schedule](running-an-event.md#the-schedule)
- [ ] Decide how many scouters watch each match (that number goes in **Quorum**), who the admins
      are, and when scouters take turns.
- [ ] Every scouter puts SPOT on their phone's home screen and opens it once with a connection.
      [Before the event](scouting.md#before-the-event-put-spot-on-your-phone)
- [ ] Practice: scouters sign in with the event's join code, an admin runs a match or two, and
      one match is sent as a QR code. The [public demo](README.md#try-it-first) works for this
      too.
- [ ] On the admins' laptop or tablet, open the admin page and the **QR scanner** page once with
      a connection, so the scanner works without one. The camera needs SPOT's address to start
      with `https://`. [The QR scanner](running-an-event.md#the-qr-scanner)
- [ ] Bring chargers and battery packs for the phones and the admins' device.

## Each morning

- [ ] Sign in on the admin page, and check that the right event is active (**Make active** if
      not).
- [ ] Put the join code's QR code where scouters can scan it.
- [ ] Watch the **Scouters** panel as scouters sign in. [The scouters](running-an-event.md#the-scouters)
- [ ] From the stands, check the **Field orientation**: **Normal** or **Flipped**, whichever
      matches the field as the scouters see it.
- [ ] Set **Quorum** to the number of scouters watching each match.
- [ ] Choose the first match: **First match**, or **Choose** beside it in the **Schedule**.

## Between matches

- [ ] As soon as a match ends on the field, press **Next match**, so scouters get their robots
      while the field is reset. [Running the matches](running-an-event.md#running-the-matches)
- [ ] When the match starts, press **Start match**, unless the quorum starts it.
- [ ] Watch for a card with a red border: a scouter disconnected while holding a robot. If they
      aren't coming back, **Release robot**.
- [ ] Scan the QR codes of phones that couldn't send.
- [ ] Now and then, look at **Not scouted** on the edit page. Ask about a missed robot; use
      **Correct match or team** for a record scouted under the wrong match or team.
      [Fixing records](running-an-event.md#fixing-records-the-edit-page)
- [ ] **Flag** a record that looks wrong, with the reason.
- [ ] When scouters take turns, the one leaving signs out from the menu, and the next one signs
      in.

## The end of each day

- [ ] Press **No match**, so no one is given a robot overnight.
- [ ] Make sure every match reached the server. Scouters open SPOT with a connection; a phone
      that lists **Not sent yet** presses **Send now**, or shows its QR codes to an admin. Check
      the QR scanner's **Not sent** list too.
- [ ] Look over **Not scouted** and the flagged records while the day is fresh.
- [ ] **Download a backup** on the **Settings** page, and keep it on a laptop. It holds every
      scouter's name, so never put it in a shared folder or in the repository. "Backups" in the
      [deployment recipes](../../deploy/README.md) says how to restore one.
      [Settings](running-an-event.md#settings)

## After the event

- [ ] One more backup, after the last match.
- [ ] Clean up the roster: **Correct name** for misspelled names on the admin page, and
      **Merge scouters** on the edit page for anyone added twice.
- [ ] Report what went wrong with SPOT through **Give feedback** in the menu, and fix what this
      guide got wrong.

#!/usr/bin/env bash
# Shows the state of the cloud workers. Run in any clone of the repository:
#   git fetch -q origin cloud-work && git show origin/cloud-work:check-workers.sh | bash
# QUIET: no push for 45 minutes (test runs take up to that). NO-BRANCH: nothing pushed 15 minutes after the start: the run waits for a
# container (the account runs about 13 at once, 'Too many tasks at once') or has not pushed yet; see its log.
git fetch -q --prune origin; now=$(date +%s); base=origin/fix/findings-open-leftovers
git rev-parse -q --verify $base >/dev/null || base=origin/development
echo "$(date -u +%H:%M) UTC"
git show origin/cloud-work:WORKERS.tsv | while IFS=$'\t' read -r job br id start st; do
 [ "$st" = run ] || { echo "$st	$job	$br"; continue; }
 r=refs/remotes/origin/$br; s=$(date -d "$start" +%s)
 if ! git rev-parse -q --verify "$r" >/dev/null; then
  [ $((now-s)) -gt 900 ] && f=NO-BRANCH || f=starting; echo "$f	$job	$br	$id"; continue; fi
 n=$(git rev-list --count "$base..$r"); t=$(git log -1 --format=%ct "$r"); [ "$n" = 0 ] && t=$s
 a=$(((now-t)/60)); [ $a -gt 45 ] && f=QUIET || f=ok
 echo "$f	$job	$n commits, last ${a} min ago	$(git log -1 --format=%s "$r" | cut -c1-70)	$id"
done

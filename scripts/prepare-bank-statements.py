"""Normalize U.S. Bank business statements for local review. Requires Poppler."""
import argparse
import calendar
import csv
import datetime as dt
import hashlib
import json
import re
import subprocess
from collections import defaultdict
from decimal import Decimal
from pathlib import Path


def cents(s):
    amount = Decimal(s.replace(',', '').replace('$', '').strip()) * 100
    if amount != amount.to_integral_value():
        raise ValueError("Invalid precision")
    return int(amount)


def redact(s):
    return ' '.join(re.sub(r'(?:\d[ -]?){6,}', '… ', s).split())[:130]


def extract(path, account, suffix, activity):
    raw = path.read_bytes()
    text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=raw,
                          stdout=subprocess.PIPE, check=True).stdout.decode()
    pages = re.findall(r'Page\s*:?\s*(\d+) (?:of|/) *(\d+)', text, re.I)
    if not pages or pages != [(str(i+1),str(len(pages))) for i in range(len(pages))]:
        raise ValueError("Missing or unexpected page sequence")
    if 'SASQUATCH CARPET CLEA' not in text.upper():
        raise ValueError("Wrong business")
    card = account == 'card'
    if card:
        if not re.search(r'Account Ending in:.*?\b'+suffix+r'\b',text):
            raise ValueError("Wrong central bill")
        dates = re.search(r'Open Date: +([0-9/]+) Closing Date: +([0-9/]+)', text)
        start, end = [dt.datetime.strptime(d,'%m/%d/%Y').date() for d in dates.groups()]
        opening = -cents(re.search(r'Previous Balance +\+ +\$?([\d,.]+)', text)[1])
        closing = -cents(re.search(r'New Balance +\$([\d,.]+)', text)[1])
    else:
        if not re.search(r'Account Number[ :]+[\d -]*'+suffix+r'\b',text):
            raise ValueError("Wrong deposit account")
        close = re.search(r'Ending Balance on (\w+ +\d+, \d{4}) +\$ +([\d,.]+)',text)
        end = dt.datetime.strptime(close[1],'%b %d, %Y').date()
        start = end.replace(day=1)
        if int(re.search(r'Number of Days in Statement Period +(\d+)',text)[1]) != end.day:
            raise ValueError("Partial calendar month")
        opening = cents(re.search(r'Beginning Balance on [A-Za-z]+ +\d+ +\$ +([\d,.]+)',text)[1])
        closing = cents(close[2])
        count = sum(map(int, re.findall(r'^(?:Other Deposits|Card Withdrawals|Card Deposits|Other Withdrawals|Checks Paid|Customer Deposits|Checks) +(\d+) +[0-9,.]+', text,re.M)))
    if end.isoformat()!=path.name[:10]:
        raise ValueError('Statement date mismatch')
    items = []
    for page, page_text in enumerate(text.split('\f'),1):
        for row in page_text.splitlines():
            if card:
                m=re.match(r'^\s*(\d\d)/(\d\d)\s+(?:\d\d/\d\d\s+)?\d{4}\s+(.+?)\s+\$([\d,.]+)(CR)?\s*$',row)
                if not m:
                    continue
                mo,day,name,amount,credit=m.groups()
                date=dt.date(end.year-int(int(mo)>end.month),int(mo),int(day))
                value=cents(amount)*(1 if credit else -1)
            else:
                m=re.match(r'^'+calendar.month_abbr[end.month]+r'\s+(\d{1,2})\s+([A-Za-z].*?)\s+\$?\s*([\d,]+\.\d\d)(-?)\s*$',row)
                if not m:
                    continue
                day,name,amount,negative=m.groups()
                date=end.replace(day=int(day))
                value=cents(amount)*(-1 if negative else 1)
            if not start<=date<=end:
                raise ValueError('Posting outside statement')
            items.append(dict(date=date.isoformat(),cents=value,name=redact(name),page=page))
    if not card and count!=len(items):
        raise ValueError('Statement line count mismatch')
    if opening+sum(i['cents'] for i in items)!=closing:
        raise ValueError('Unbalanced statement')
    # CSV gives merchant names omitted on the first line of debit-card PDFs.
    # Never assign a merchant by position if there is more than one possibility.
    by_key=defaultdict(list)
    for item in items:
        by_key[(item['date'],item['cents'])].append(item)
    if activity:
        exported={k:v for k,v in activity.items() if start.isoformat()<=k[0]<=end.isoformat() and k[1]}
        if {k:len(v) for k,v in exported.items()}!={k:len(v) for k,v in by_key.items() if k[1]}:
            raise ValueError("Activity export does not agree with statement")
        for k,v in exported.items():
            if len(v)==1:
                by_key[k][0]['name']=v[0]
    return dict(account=account, starts=start.isoformat(),ends=end.isoformat(),
                opening_cents=opening,closing_cents=closing,lines=items,
                source_hash=hashlib.sha256(raw).hexdigest())


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--year',type=int,required=True)
    for k in ('checking','savings','card'):
        parser.add_argument('--'+k,required=True)
    args=parser.parse_args()
    statements=[]
    for account in ('checking','savings','card'):
        suffix=getattr(args,account)
        if not re.fullmatch(r'\d{4}',suffix):
            raise ValueError("Use four-digit suffixes")
        activity=defaultdict(list)
        export,=args.directory.glob('* - '+suffix+'_01-01-'+str(args.year)+'_*.csv')
        with export.open(encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                activity[(r['Date'],cents(r['Amount']))].append(redact(r['Name']))
        cycles=sorted(p for p in args.directory.glob('* Statement - USB * '+suffix+'.pdf')
                      if p.name.startswith((str(args.year)+'-',str(args.year-1)+'-12-')))
        previous=None
        for f in cycles:
            # First central bill of a year spans two calendar years.
            current=extract(f,account,suffix,activity if f.name.startswith(str(args.year)) and
                            not (account=='card' and f.name[5:7]=='01') else None)
            if previous and (previous['closing_cents']!=current['opening_cents'] or
                    dt.date.fromisoformat(previous['ends'])+dt.timedelta(days=1)!=dt.date.fromisoformat(current['starts'])):
                raise ValueError("Missing or discontinuous statement at "+current['ends'])
            statements.append(current)
            previous=current
    print(json.dumps(statements))


if __name__=='__main__':
    main()

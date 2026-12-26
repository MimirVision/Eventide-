import { describe, expect, it } from 'vitest';
import { callIn, onPaper, pieces, placeLine, type Piece } from '../src/core/notes.ts';

const JOIN = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_YTRiZWQ2ZjUtZDAyMy00NTYzLTk5ZDItOWI0ZGM1ZWQ1ZDk1%40thread.v2/0?context=%7b%22Tid%22%3a%2200000000%22%7d';
const WRAPPED = `https://eur03.safelinks.protection.outlook.com/ap/t-59584e83/?url=${encodeURIComponent(JOIN)}&data=05%7C02%7Ckim%40example.com%7C1&sdata=abc%3D&reserved=0`;
const LINE = '_'.repeat(80);
/** Shown as [words](address), and a line across as ---. */
const shown = (l: Piece[]) => l.map((p) => (p === null ? '---' : typeof p === 'string' ? p : `[${p.text}](${p.to})`)).join('');

describe('what is written in an invitation', () => {
  it('makes a link of its words, as Outlook writes them', () => {
    expect(shown(pieces(`Hi all,\r\n\r\nSee you there.\r\n\r\n${LINE}\r\nMicrosoft Teams Need help?<https://aka.ms/JoinTeamsMeeting?omkt=en-US>\r\nJoin the meeting now<${JOIN}>\r\nMeeting ID: 345 678 901 234\r\nPasscode: aBcDeF\r\n${LINE}\r\nFor organizers: Meeting options<https://teams.microsoft.com/meetingOptions/?organizerId=1> | Reset dial-in PIN<https://dialin.teams.microsoft.com/usp/pstnconferencing>\r\n${LINE}\r\n`))).toBe(
      `Hi all,\n\nSee you there.---[Microsoft Teams Need help?](https://aka.ms/JoinTeamsMeeting?omkt=en-US)\n[Join the meeting now](${JOIN})\nMeeting ID: 345 678 901 234\nPasscode: aBcDeF---For organizers: [Meeting options](https://teams.microsoft.com/meetingOptions/?organizerId=1) | [Reset dial-in PIN](https://dialin.teams.microsoft.com/usp/pstnconferencing)`,
    );
  });
  it.each([
    ['See www.example.com. Or write to kim@example.com, +47 22 33 44 55', 'See [www.example.com](https://www.example.com). Or write to [kim@example.com](mailto:kim@example.com), [+47 22 33 44 55](tel:+4722334455)'],
    ['Kim Dahl <kim@example.com>', 'Kim Dahl <[kim@example.com](mailto:kim@example.com)>'],
    ['Kim Dahl<mailto:kim@example.com>', '[Kim Dahl](mailto:kim@example.com)'],
    ['kim@example.com<mailto:kim@example.com>', '[kim@example.com](mailto:kim@example.com)'],
    ['www.example.com<http://www.example.com/>', '[www.example.com](http://www.example.com/)'],
    ['www.example.com<https://elsewhere.example.net/a>', '[elsewhere.example.net/a](https://elsewhere.example.net/a)'],
    ['The agenda <https://example.com/a>', 'The agenda [example.com/a](https://example.com/a)'],
    ['<https://example.com/a>', '[example.com/a](https://example.com/a)'],
    ['The notes from the last time that we met are here<https://example.com/a>, read them', 'The notes from the last time that we met are [here](https://example.com/a), read them'],
    ['+47 21 40 00 00,,123456789#<tel:+4721400000,,123456789#> Norway, Oslo', '[+47 21 40 00 00,,123456789#](tel:+4721400000,,123456789%23) Norway, Oslo'],
    ['Budget [cid:image001.png@01DA] is 2 < 3 and 5 > 4', 'Budget  is 2 < 3 and 5 > 4'],
    ['One\n\n\n\nTwo', 'One\n\nTwo'],
    [`${LINE}\nOne\n----------\n==========\nTwo\n${LINE}`, 'One---Two'],
    ['', ''],
  ])('%s', (text, want) => expect(shown(pieces(text))).toBe(want));
  it('says a long address in short, and where one of Outlook’s leads', () => {
    expect(shown(pieces(`Here: ${JOIN}`))).toBe(`Here: [teams.microsoft.com/l/meetup-join/19%3amee…](${JOIN})`);
    expect(shown(pieces('<https://eur03.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa&data=1>'))).toBe('[example.com/a](https://eur03.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa&data=1)');
  });
  it('is quick with a very long text', () => {
    const t = performance.now();
    pieces(`${'word '.repeat(40_000)}\n${'_'.repeat(9)} `.repeat(3) + '<'.repeat(5000));
    expect(performance.now() - t).toBeLessThan(400);
  });
  it('has no addresses on paper, and ends after a word', () => {
    expect(onPaper(`Agenda\n${LINE}\nJoin the meeting now<${JOIN}>\nMeeting ID: 345`, 600)).toBe('Agenda\n\nJoin the meeting now\nMeeting ID: 345');
    expect(onPaper('one two three four', 11)).toBe('one two …');
  });
});

describe('a place on one line', () => {
  it.each([
    ['Mill Street 12\nOslo', 'Mill Street 12'],
    ['Microsoft Teams Meeting', 'Microsoft Teams Meeting'],
    ['Room 4 | https://us02web.zoom.us/j/123', 'Room 4'],
    ['https://us02web.zoom.us/j/123?pwd=a', 'Video call'],
    [WRAPPED, 'Video call'],
    ['https://www.example.com/a/b', 'example.com'],
    ['https://eur03.safelinks.protection.outlook.com/?url=https%3A%2F%2Fwww.example.com%2Fa&data=1', 'example.com'],
  ])('%s', (place, want) => expect(placeLine(place)).toBe(want));
});

describe('the call in it', () => {
  it.each([
    [`Join the meeting now<${JOIN}>\nMeeting ID`, JOIN],
    [`Join the meeting now<${WRAPPED}>`, JOIN],
    ['https://us02web.zoom.us/j/123456?pwd=abc', 'https://us02web.zoom.us/j/123456?pwd=abc'],
    ['https://teams.microsoft.com/meet/2345?p=xyz', 'https://teams.microsoft.com/meet/2345?p=xyz'],
    [`Join the meeting now<${WRAPPED}>\nFor organizers: Meeting options<https://teams.microsoft.com/meetingOptions/?organizerId=1> | Reset dial-in PIN<https://dialin.teams.microsoft.com/usp/pstnconferencing>`, JOIN],
    ['Find your number: https://us02web.zoom.us/u/kdXyz\nhttps://us02web.zoom.us/j/89012345678?pwd=a.1', 'https://us02web.zoom.us/j/89012345678?pwd=a.1'],
    ['https://company.zoom.us/my/kim', 'https://company.zoom.us/my/kim'],
    ['https://teams.live.com/meet/9412345678901?p=abc', 'https://teams.live.com/meet/9412345678901?p=abc'],
    ['https://meet.google.com/abc-defg-hij (https://support.google.com/a/users/answer/9282720)', 'https://meet.google.com/abc-defg-hij'],
    ['https://help.webex.com/a and https://company.webex.com/company/j.php?MTID=m1', 'https://company.webex.com/company/j.php?MTID=m1'],
    ['https://support.zoom.us/hc and https://teams.microsoft.com/l/channel/19', undefined],
    ['https://notzoom.us/j/1 and https://example.com/zoom.us/', undefined],
    ['https://eur03.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa&data=1', undefined],
    ['https://eur03.safelinks.protection.outlook.com/?url=%E0%A4%A&data=1', undefined],
    ['', undefined],
  ])('%s', (text, want) => expect(callIn(text)).toBe(want));
});

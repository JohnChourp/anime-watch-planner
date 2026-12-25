import { plainText } from './plain-text';

/** Decision Β1 of the details page (B1.2). */
describe('plainText', () => {
  it('starts a new line at each <br> only: a raw line break is a space', () => {
    expect(plainText('One<br>\nTwo\r\nthree<BR />four')).toBe('One\nTwo three\nfour');
  });

  it('keeps at most one empty line in a row, and none around the text', () => {
    expect(plainText('<br>\nOne<br>\n<br>\n<br><br>Two<br><br>')).toBe('One\n\nTwo');
  });

  it('drops the other tags and reads the characters written as codes', () => {
    expect(plainText('<b>Note:</b> <i>Fish &amp; Chips</i> &lt;3 I <3 it')).toBe('Note: Fish & Chips <3 I <3 it');
  });

  it('never gives markup back', () => {
    expect(plainText('A<img src=x onerror="alert(1)">B<script>alert(2)</script>')).not.toContain('<');
  });
});

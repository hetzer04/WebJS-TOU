import { BoundedCacheService } from '../src/common/cache.service';
import {
  computeLatestGradedResult,
  escapeCsvCell,
  evaluateSubmissionWindow,
  formatCsvRow,
  parseReportPeriod,
  validatePasswordStrength,
  validateScoreRange,
} from '../src/common/domain-rules';

describe('StudyTrack Domain Rules & Cache (Unit Tests)', () => {
  it('1. computeLatestGradedResult берет балл последней оцененной версии и обрабатывает пустой набор', () => {
    expect(computeLatestGradedResult([])).toEqual({
      effectiveScore: null,
      gradedVersionNumber: null,
      latestVersionNumber: null,
      hasLateSubmission: false,
    });

    const result = computeLatestGradedResult([
      {
        versionNumber: 1,
        status: 'graded',
        currentScore: 70,
        isLate: false,
        submittedAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        versionNumber: 2,
        status: 'graded',
        currentScore: 88,
        isLate: false,
        submittedAt: new Date('2026-12-02T10:00:00Z'),
      },
      {
        versionNumber: 3,
        status: 'submitted',
        currentScore: null,
        isLate: true,
        submittedAt: new Date('2026-12-03T10:00:00Z'),
      },
    ]);

    expect(result).toEqual({
      effectiveScore: 88,
      gradedVersionNumber: 2,
      latestVersionNumber: 3,
      hasLateSubmission: true,
    });
  });

  it('2. evaluateSubmissionWindow проверяет граничный момент срока и запрет просрочки (409)', () => {
    const dueAt = new Date('2026-12-10T18:00:00.000Z');
    // Точное совпадение с дедлайном не считается просрочкой
    expect(evaluateSubmissionWindow(dueAt, dueAt, false)).toEqual({
      isLate: false,
    });

    const oneMsLate = new Date(dueAt.getTime() + 1);
    expect(evaluateSubmissionWindow(oneMsLate, dueAt, true)).toEqual({
      isLate: true,
    });

    expect(() => evaluateSubmissionWindow(oneMsLate, dueAt, false)).toThrow(
      /Срок сдачи задания истек/,
    );
  });

  it('3. validateScoreRange и validatePasswordStrength проверяют границы баллов и 72 байта bcrypt', () => {
    expect(() => validateScoreRange(0, 100)).not.toThrow();
    expect(() => validateScoreRange(100, 100)).not.toThrow();
    expect(() => validateScoreRange(-1, 100)).toThrow();
    expect(() => validateScoreRange(101, 100)).toThrow();
    expect(() => validateScoreRange(50.5, 100)).toThrow();

    expect(() => validatePasswordStrength('Short123!')).toThrow();
    expect(() => validatePasswordStrength('ValidPassword2026!')).not.toThrow();
    // 40 кириллических символов = 80 байт UTF-8 (> 72 байт bcrypt)
    const cyrillicOver72Bytes = 'ПарольПревышающийПределСемьдесятДваБайта123';
    expect(Buffer.byteLength(cyrillicOver72Bytes, 'utf8')).toBeGreaterThan(72);
    expect(() => validatePasswordStrength(cyrillicOver72Bytes)).toThrow(
      /72 байта/,
    );
  });

  it('4. escapeCsvCell и formatCsvRow нейтрализуют формулы и экранируют спецсимволы CSV', () => {
    expect(escapeCsvCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
    expect(escapeCsvCell('+cmd|"/C calc"!A0')).toBe('"\'+cmd|""/C calc""!A0"');
    expect(escapeCsvCell('-15')).toBe("'-15");
    expect(escapeCsvCell('@formula')).toBe("'@formula");
    expect(formatCsvRow(['JS-306', 'Текст, с "кавычками"', '=1+1'])).toBe(
      'JS-306,"Текст, с ""кавычками""",\'=1+1\r\n',
    );
  });

  it('5. parseReportPeriod принимает календарную дату и отклоняет период более 90 дней', () => {
    const valid = parseReportPeriod('2026-10-01', '2026-12-15');
    expect(valid.from.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(valid.to.toISOString()).toBe('2026-12-15T23:59:59.999Z');

    expect(() => parseReportPeriod('2026-01-01', '2026-06-01')).toThrow(
      /90 дней/,
    );
    expect(() => parseReportPeriod('2026-12-10', '2026-12-01')).toThrow();
  });

  it('6. BoundedCacheService ограничивает размер 100 ключами и очищает префиксы', () => {
    const cache = new BoundedCacheService();
    for (let i = 0; i < 105; i += 1) {
      cache.set(`course:detail:${i}`, { id: i }, 60_000);
    }
    expect(cache.stats().size).toBe(100);
    expect(cache.get('course:detail:0')).toBeUndefined();
    expect(cache.get('course:detail:104')).toEqual({ id: 104 });

    cache.delByPrefix('course:detail:');
    expect(cache.stats().size).toBe(0);
  });
});

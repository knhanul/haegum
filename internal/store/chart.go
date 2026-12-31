package store

import (
	"context"
	"database/sql"
	"strings"
	"unicode"

	"github.com/knhanul/haegum/internal/fingering"
)

// 운지표. 사용자가 음마다 적은 기본 운지다. 비어 있는 음은 비어 있는 채로 두고 추측해서 채우지 않는다.

type ChartRow struct {
	Midi int    `json:"midi"`
	Raw  string `json:"raw"`
	Alt  string `json:"alt"` // 다른 자리에서 잡는 운지. 없으면 빈칸
}

func scanChart(r *sql.Rows) (c ChartRow, err error) { return c, r.Scan(&c.Midi, &c.Raw, &c.Alt) }

const chartSelect = `SELECT midi, raw, alt FROM finger_charts WHERE system_id = ? ORDER BY midi`

func (d *DB) Chart(ctx context.Context, userID, systemID string) ([]ChartRow, error) {
	if _, err := d.System(ctx, userID, systemID); err != nil {
		return nil, err
	}
	return queryAll(ctx, d, scanChart, chartSelect, systemID)
}

func cleanMark(s *string) bool {
	*s = strings.TrimSpace(*s)
	return len([]rune(*s)) <= 16 && !strings.ContainsFunc(*s, unicode.IsControl)
}

// SaveChart 는 운지표 전체를 바꾼다. 기본 운지를 비운 음은 표에서 뺀다.
func (d *DB) SaveChart(ctx context.Context, userID, systemID string, rows []ChartRow) ([]ChartRow, error) {
	if _, err := d.System(ctx, userID, systemID); err != nil {
		return nil, err
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM finger_charts WHERE system_id = ?`, systemID); err != nil {
			return err
		}
		seen := map[int]bool{}
		for _, r := range rows {
			if r.Midi < 0 || r.Midi > 127 || seen[r.Midi] || !cleanMark(&r.Raw) || !cleanMark(&r.Alt) {
				return badInput("운지표의 음과 기호를 확인해 주세요. 기호는 16자까지입니다")
			}
			seen[r.Midi] = true
			if r.Raw == "" {
				if r.Alt != "" {
					return badInput("다른 운지만 적은 음이 있습니다. 기본 운지를 먼저 적어 주세요")
				}
				continue
			}
			if r.Alt == r.Raw {
				r.Alt = ""
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO finger_charts VALUES (?, ?, ?, ?, ?)`, systemID, r.Midi, r.Raw, r.Alt, d.now()); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `UPDATE symbol_systems SET rev = rev + 1, updated_at = ? WHERE id = ?`, d.now(), systemID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return d.Chart(ctx, userID, systemID)
}

func chartOf(rows []ChartRow) map[int]fingering.Chart {
	m := map[int]fingering.Chart{}
	for _, r := range rows {
		m[r.Midi] = fingering.Chart{Raw: r.Raw, Alt: r.Alt}
	}
	return m
}

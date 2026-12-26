// Package media 는 NAS 에 있는 원본을 읽는다. 쓰기, 변환, 디스크 캐시는 하지 않는다.
package media

import (
	"context"
	"errors"
	"sync/atomic"
	"time"
)

var (
	// ErrBusy 는 NAS 읽기 자리가 모두 찼다는 뜻이다.
	ErrBusy = errors.New("nas busy")
	// ErrTimeout 은 NAS 가 제때 답하지 않았다는 뜻이다. 멈춘 읽기는 끝날 때까지 자리를 차지한다.
	ErrTimeout = errors.New("nas timeout")
)

// Gate 는 동시에 진행하는 NAS 읽기 수와 기다리는 요청 수를 제한한다.
// SMB 읽기는 커널에서 멈출 수 있어서, 요청이 포기해도 실제 작업이 끝나야 자리를 돌려준다.
type Gate struct {
	slots   chan struct{}
	waiting atomic.Int32
	maxWait int32
}

func NewGate(slots, maxWait int) *Gate {
	return &Gate{slots: make(chan struct{}, slots), maxWait: int32(maxWait)}
}

func (g *Gate) InUse() int { return len(g.slots) }

type result[T any] struct {
	v   T
	err error
}

// Do 는 자리를 얻어 fn 을 실행한다. 기다리다 포기하면 fn 의 결과는 나중에 discard 로 정리한다.
func Do[T any](ctx context.Context, g *Gate, timeout time.Duration, fn func() (T, error), discard func(T)) (T, error) {
	var zero T
	ctx, cancel := context.WithTimeoutCause(ctx, timeout, ErrTimeout)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return zero, context.Cause(ctx)
	}
	select {
	case g.slots <- struct{}{}:
	default:
		if g.waiting.Add(1) > g.maxWait {
			g.waiting.Add(-1)
			return zero, ErrBusy
		}
		select {
		case g.slots <- struct{}{}:
			g.waiting.Add(-1)
		case <-ctx.Done():
			g.waiting.Add(-1)
			if errors.Is(context.Cause(ctx), ErrTimeout) {
				return zero, ErrBusy
			}
			return zero, context.Cause(ctx)
		}
	}
	ch := make(chan result[T], 1)
	go func() {
		defer func() { <-g.slots }()
		v, err := fn()
		ch <- result[T]{v, err}
	}()
	select {
	case r := <-ch:
		return r.v, r.err
	case <-ctx.Done():
		if discard != nil {
			go func() {
				if r := <-ch; r.err == nil {
					discard(r.v)
				}
			}()
		}
		return zero, context.Cause(ctx)
	}
}

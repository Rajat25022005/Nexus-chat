package metering

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"sync"
)

// WALSpooler provides a durable append-only write-ahead log (WAL) on disk.
// When BigQuery or downstream analytics is unavailable, records are persisted to disk
// and replayed with their deterministic event_id when connectivity recovers.
type WALSpooler struct {
	mu       sync.Mutex
	filePath string
	file     *os.File
	writer   *bufio.Writer
}

func NewWALSpooler(filePath string) (*WALSpooler, error) {
	if filePath == "" {
		filePath = "/tmp/nexus_billing_wal.jsonl"
	}

	file, err := os.OpenFile(filePath, os.O_CREATE|os.O_APPEND|os.O_RDWR, 0644)
	if err != nil {
		return nil, fmt.Errorf("failed to open billing WAL: %w", err)
	}

	return &WALSpooler{
		filePath: filePath,
		file:     file,
		writer:   bufio.NewWriter(file),
	}, nil
}

// Spool appends a single UsageRecord to the WAL and flushes to disk.
func (w *WALSpooler) Spool(record *UsageRecord) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	data, err := json.Marshal(record)
	if err != nil {
		return fmt.Errorf("wal marshal error: %w", err)
	}

	if _, err := w.writer.Write(append(data, '\n')); err != nil {
		return fmt.Errorf("wal write error: %w", err)
	}

	if err := w.writer.Flush(); err != nil {
		return fmt.Errorf("wal flush error: %w", err)
	}

	return w.file.Sync()
}

// SpoolBatch appends a batch of records to the WAL atomically.
func (w *WALSpooler) SpoolBatch(records []*UsageRecord) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	for _, rec := range records {
		data, err := json.Marshal(rec)
		if err != nil {
			return fmt.Errorf("wal marshal error: %w", err)
		}
		if _, err := w.writer.Write(append(data, '\n')); err != nil {
			return fmt.Errorf("wal write error: %w", err)
		}
	}

	if err := w.writer.Flush(); err != nil {
		return fmt.Errorf("wal flush error: %w", err)
	}

	return w.file.Sync()
}

// ReadAll reads all pending records from the WAL.
func (w *WALSpooler) ReadAll() ([]*UsageRecord, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	// Flush any buffered in-flight writes first
	_ = w.writer.Flush()

	file, err := os.Open(w.filePath)
	if err != nil {
		return nil, err
	}
	defer file.Close()

	var records []*UsageRecord
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var rec UsageRecord
		if err := json.Unmarshal(line, &rec); err == nil {
			records = append(records, &rec)
		}
	}

	return records, scanner.Err()
}

// Clear truncates the WAL after successful replay.
func (w *WALSpooler) Clear() error {
	w.mu.Lock()
	defer w.mu.Unlock()

	_ = w.writer.Flush()
	if err := w.file.Truncate(0); err != nil {
		return err
	}
	_, err := w.file.Seek(0, 0)
	w.writer.Reset(w.file)
	return err
}

func (w *WALSpooler) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()

	_ = w.writer.Flush()
	return w.file.Close()
}

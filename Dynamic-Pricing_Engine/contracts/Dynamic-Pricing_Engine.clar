;; Sentiment-Based Dynamic Pricing Engine Smart Contract
;; This contract adjusts product prices based on market sentiment scores

;; Constants
(define-constant CONTRACT_OWNER tx-sender)
(define-constant ERR_UNAUTHORIZED (err u100))
(define-constant ERR_INVALID_PRODUCT (err u101))
(define-constant ERR_INVALID_SENTIMENT (err u102))
(define-constant ERR_PRICE_TOO_LOW (err u103))

;; Data Variables
(define-data-var update-counter uint u0)
(define-data-var max-price-adjustment uint u50) ;; 50% max adjustment
(define-data-var min-price-floor uint u100) ;; minimum price in micro-STX

;; Data Maps
(define-map products 
  { product-id: uint }
  {
    base-price: uint,
    current-price: uint,
    update-id: uint,
    active: bool
  })

(define-map sentiment-scores
  { product-id: uint }
  {
    score: int, ;; -100 to +100
    confidence: uint, ;; 0 to 100
    update-id: uint,
    source: principal
  })

(define-map authorized-oracles
  { oracle: principal }
  { active: bool })

;; Helper Functions
(define-private (get-next-update-id)
  (let ((current-id (var-get update-counter)))
    (var-set update-counter (+ current-id u1))
    (+ current-id u1)))

(define-private (abs-int (value int))
  (if (< value 0) (* value -1) value))

;; Product Management Functions

(define-public (add-product (product-id uint) (base-price uint))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (asserts! (> base-price (var-get min-price-floor)) ERR_PRICE_TOO_LOW)
    (map-set products
      { product-id: product-id }
      {
        base-price: base-price,
        current-price: base-price,
        update-id: (get-next-update-id),
        active: true
      })
    (ok true)))

(define-public (deactivate-product (product-id uint))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (match (map-get? products { product-id: product-id })
      product (begin
        (map-set products
          { product-id: product-id }
          (merge product { active: false }))
        (ok true))
      ERR_INVALID_PRODUCT)))

;; Oracle Management Functions

(define-public (authorize-oracle (oracle principal))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (map-set authorized-oracles
      { oracle: oracle }
      { active: true })
    (ok true)))

(define-public (revoke-oracle (oracle principal))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (map-set authorized-oracles
      { oracle: oracle }
      { active: false })
    (ok true)))

;; Sentiment Update Functions

(define-public (update-sentiment (product-id uint) (score int) (confidence uint))
  (begin
    ;; Verify oracle authorization
    (asserts! (default-to false 
      (get active (map-get? authorized-oracles { oracle: tx-sender }))) 
      ERR_UNAUTHORIZED)
    ;; Validate sentiment score range
    (asserts! (and (>= score -100) (<= score 100)) ERR_INVALID_SENTIMENT)
    ;; Validate confidence range
    (asserts! (<= confidence u100) ERR_INVALID_SENTIMENT)
    ;; Verify product exists
    (asserts! (is-some (map-get? products { product-id: product-id })) 
      ERR_INVALID_PRODUCT)
    
    ;; Update sentiment score
    (map-set sentiment-scores
      { product-id: product-id }
      {
        score: score,
        confidence: confidence,
        update-id: (get-next-update-id),
        source: tx-sender
      })
    
    ;; Trigger price update
    (update-price-internal product-id)))

;; Price Calculation Functions

(define-private (calculate-price-adjustment (sentiment-score int) (confidence uint))
  ;; Calculate adjustment percentage based on sentiment and confidence
  ;; Formula: (sentiment * confidence) / 10000 to get percentage
  (/ (* sentiment-score (to-int confidence)) 10000))

(define-private (apply-price-change (base-price uint) (adjustment-percent int))
  (let ((abs-adjustment (abs-int adjustment-percent))
        (price-change (/ (* base-price (to-uint abs-adjustment)) u100)))
    (if (> adjustment-percent 0)
      ;; Positive sentiment - increase price
      (+ base-price price-change)
      ;; Negative sentiment - decrease price (but not below minimum)
      (if (> base-price price-change)
        (- base-price price-change)
        (var-get min-price-floor)))))

(define-private (update-price-internal (product-id uint))
  (match (map-get? products { product-id: product-id })
    product
    (match (map-get? sentiment-scores { product-id: product-id })
      sentiment
      (let ((base-price (get base-price product))
            (raw-adjustment (calculate-price-adjustment 
                           (get score sentiment) 
                           (get confidence sentiment)))
            (max-adj (to-int (var-get max-price-adjustment))))
        ;; Cap adjustment at maximum allowed percentage
        (let ((capped-adjustment (if (> raw-adjustment max-adj)
                                  max-adj
                                  (if (< raw-adjustment (* max-adj -1))
                                    (* max-adj -1)
                                    raw-adjustment))))
          ;; Calculate new price
          (let ((new-price (apply-price-change base-price capped-adjustment)))
            ;; Update product with new price
            (map-set products
              { product-id: product-id }
              (merge product {
                current-price: new-price,
                update-id: (get-next-update-id)
              }))
            (ok new-price))))
      ;; No sentiment data available, return current price
      (ok (get current-price product)))
    ERR_INVALID_PRODUCT))

;; Manual Price Update (for testing or admin override)
(define-public (manual-price-update (product-id uint))
  (begin
    (asserts! (default-to false 
      (get active (map-get? authorized-oracles { oracle: tx-sender }))) 
      ERR_UNAUTHORIZED)
    (update-price-internal product-id)))

;; Query Functions

(define-read-only (get-product-info (product-id uint))
  (map-get? products { product-id: product-id }))

(define-read-only (get-current-price (product-id uint))
  (match (map-get? products { product-id: product-id })
    product (some (get current-price product))
    none))

(define-read-only (get-sentiment-info (product-id uint))
  (map-get? sentiment-scores { product-id: product-id }))

(define-read-only (get-price-summary (product-id uint))
  (match (map-get? products { product-id: product-id })
    product
    (match (map-get? sentiment-scores { product-id: product-id })
      sentiment
      (some {
        product-id: product-id,
        base-price: (get base-price product),
        current-price: (get current-price product),
        sentiment-score: (get score sentiment),
        confidence: (get confidence sentiment),
        product-update-id: (get update-id product),
        sentiment-update-id: (get update-id sentiment)
      })
      (some {
        product-id: product-id,
        base-price: (get base-price product),
        current-price: (get current-price product),
        sentiment-score: 0,
        confidence: u0,
        product-update-id: (get update-id product),
        sentiment-update-id: u0
      }))
    none))

(define-read-only (is-oracle-authorized (oracle principal))
  (default-to false (get active (map-get? authorized-oracles { oracle: oracle }))))

(define-read-only (get-system-stats)
  {
    total-updates: (var-get update-counter),
    max-adjustment: (var-get max-price-adjustment),
    min-price-floor: (var-get min-price-floor)
  })

;; Administrative Functions

(define-public (update-max-adjustment (new-max uint))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (asserts! (<= new-max u100) ERR_INVALID_SENTIMENT) ;; Max 100%
    (var-set max-price-adjustment new-max)
    (ok true)))

(define-public (update-min-price-floor (new-floor uint))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (var-set min-price-floor new-floor)
    (ok true)))

(define-public (emergency-reset-price (product-id uint))
  (begin
    (asserts! (is-eq tx-sender CONTRACT_OWNER) ERR_UNAUTHORIZED)
    (match (map-get? products { product-id: product-id })
      product (begin
        (map-set products
          { product-id: product-id }
          (merge product {
            current-price: (get base-price product),
            update-id: (get-next-update-id)
          }))
        (ok true))
      ERR_INVALID_PRODUCT)))

;; Batch Operations
(define-public (batch-update-sentiment (updates (list 10 {product-id: uint, score: int, confidence: uint})))
  (begin
    (asserts! (default-to false 
      (get active (map-get? authorized-oracles { oracle: tx-sender }))) 
      ERR_UNAUTHORIZED)
    (ok (map update-single-sentiment updates))))

(define-private (update-single-sentiment (update {product-id: uint, score: int, confidence: uint}))
  (let ((product-id (get product-id update))
        (score (get score update))
        (confidence (get confidence update)))
    (if (and 
          (and (>= score -100) (<= score 100))
          (<= confidence u100)
          (is-some (map-get? products { product-id: product-id })))
      (begin
        (map-set sentiment-scores
          { product-id: product-id }
          {
            score: score,
            confidence: confidence,
            update-id: (get-next-update-id),
            source: tx-sender
          })
        (update-price-internal product-id))
      (err u999))))

;; Purchase Function (simplified)
(define-public (get-purchase-quote (product-id uint) (quantity uint))
  (match (map-get? products { product-id: product-id })
    product
    (if (get active product)
      (let ((total-cost (* (get current-price product) quantity)))
        (ok {
          product-id: product-id,
          quantity: quantity,
          unit-price: (get current-price product),
          total-cost: total-cost,
          quote-update-id: (get update-id product)
        }))
      ERR_INVALID_PRODUCT)
    ERR_INVALID_PRODUCT))
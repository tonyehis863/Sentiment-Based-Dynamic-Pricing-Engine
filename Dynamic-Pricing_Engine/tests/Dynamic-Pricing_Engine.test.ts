import { describe, it, expect, beforeEach } from 'vitest'

// Mock Clarity contract interactions
class MockSentimentPricingContract {
  constructor() {
    this.products = new Map()
    this.sentimentScores = new Map()
    this.authorizedOracles = new Map()
    this.updateCounter = 0
    this.maxPriceAdjustment = 50
    this.minPriceFloor = 100
    this.contractOwner = 'ST1OWNER'
  }

  // Helper function to get next update ID
  getNextUpdateId() {
    this.updateCounter += 1
    return this.updateCounter
  }

  // Helper function for absolute value
  absInt(value) {
    return value < 0 ? value * -1 : value
  }

  // Add product function
  addProduct(sender, productId, basePrice) {
    if (sender !== this.contractOwner) {
      return { error: 'ERR_UNAUTHORIZED' }
    }
    if (basePrice <= this.minPriceFloor) {
      return { error: 'ERR_PRICE_TOO_LOW' }
    }

    this.products.set(productId, {
      basePrice,
      currentPrice: basePrice,
      updateId: this.getNextUpdateId(),
      active: true
    })
    return { success: true }
  }

  // Authorize oracle
  authorizeOracle(sender, oracle) {
    if (sender !== this.contractOwner) {
      return { error: 'ERR_UNAUTHORIZED' }
    }
    this.authorizedOracles.set(oracle, { active: true })
    return { success: true }
  }

  // Calculate price adjustment
  calculatePriceAdjustment(sentimentScore, confidence) {
    return Math.floor((sentimentScore * confidence) / 10000)
  }

  // Apply price change
  applyPriceChange(basePrice, adjustmentPercent) {
    const absAdjustment = this.absInt(adjustmentPercent)
    const priceChange = Math.floor((basePrice * absAdjustment) / 100)
    
    if (adjustmentPercent > 0) {
      return basePrice + priceChange
    } else {
      return basePrice > priceChange ? basePrice - priceChange : this.minPriceFloor
    }
  }

  // Update sentiment
  updateSentiment(sender, productId, score, confidence) {
    // Check oracle authorization
    const oracle = this.authorizedOracles.get(sender)
    if (!oracle || !oracle.active) {
      return { error: 'ERR_UNAUTHORIZED' }
    }

    // Validate inputs
    if (score < -100 || score > 100 || confidence > 100) {
      return { error: 'ERR_INVALID_SENTIMENT' }
    }

    const product = this.products.get(productId)
    if (!product) {
      return { error: 'ERR_INVALID_PRODUCT' }
    }

    // Update sentiment
    this.sentimentScores.set(productId, {
      score,
      confidence,
      updateId: this.getNextUpdateId(),
      source: sender
    })

    // Update price
    return this.updatePriceInternal(productId)
  }

  // Internal price update
  updatePriceInternal(productId) {
    const product = this.products.get(productId)
    const sentiment = this.sentimentScores.get(productId)
    
    if (!product) {
      return { error: 'ERR_INVALID_PRODUCT' }
    }

    if (!sentiment) {
      return { success: product.currentPrice }
    }

    const rawAdjustment = this.calculatePriceAdjustment(sentiment.score, sentiment.confidence)
    const maxAdj = this.maxPriceAdjustment
    
    // Cap adjustment
    let cappedAdjustment = rawAdjustment
    if (rawAdjustment > maxAdj) cappedAdjustment = maxAdj
    if (rawAdjustment < -maxAdj) cappedAdjustment = -maxAdj

    // Calculate new price
    const newPrice = this.applyPriceChange(product.basePrice, cappedAdjustment)
    
    // Update product
    product.currentPrice = newPrice
    product.updateId = this.getNextUpdateId()
    this.products.set(productId, product)

    return { success: newPrice }
  }

  // Get current price
  getCurrentPrice(productId) {
    const product = this.products.get(productId)
    return product ? product.currentPrice : null
  }

  // Get product info
  getProductInfo(productId) {
    return this.products.get(productId) || null
  }

  // Get sentiment info
  getSentimentInfo(productId) {
    return this.sentimentScores.get(productId) || null
  }
}

describe('Sentiment-Based Dynamic Pricing Engine', () => {
  let contract
  const owner = 'ST1OWNER'
  const oracle1 = 'ST1ORACLE1'
  const oracle2 = 'ST1ORACLE2'

  beforeEach(() => {
    contract = new MockSentimentPricingContract()
  })

  describe('Product Management', () => {
    it('should add a product successfully', () => {
      const result = contract.addProduct(owner, 1, 1000)
      expect(result.success).toBe(true)
      
      const product = contract.getProductInfo(1)
      expect(product.basePrice).toBe(1000)
      expect(product.currentPrice).toBe(1000)
      expect(product.active).toBe(true)
    })

    it('should reject product addition from non-owner', () => {
      const result = contract.addProduct('ST1HACKER', 1, 1000)
      expect(result.error).toBe('ERR_UNAUTHORIZED')
    })

    it('should reject product with price below minimum', () => {
      const result = contract.addProduct(owner, 1, 50)
      expect(result.error).toBe('ERR_PRICE_TOO_LOW')
    })
  })

  describe('Oracle Management', () => {
    it('should authorize oracle successfully', () => {
      const result = contract.authorizeOracle(owner, oracle1)
      expect(result.success).toBe(true)
      
      const oracle = contract.authorizedOracles.get(oracle1)
      expect(oracle.active).toBe(true)
    })

    it('should reject oracle authorization from non-owner', () => {
      const result = contract.authorizeOracle('ST1HACKER', oracle1)
      expect(result.error).toBe('ERR_UNAUTHORIZED')
    })
  })

  describe('Sentiment Updates and Price Calculations', () => {
    beforeEach(() => {
      // Setup product and oracle
      contract.addProduct(owner, 1, 1000)
      contract.authorizeOracle(owner, oracle1)
    })

    it('should update sentiment and increase price for positive sentiment', () => {
      const result = contract.updateSentiment(oracle1, 1, 30, 80)
      expect(result.success).toBeGreaterThan(1000) // Price should increase
      
      const newPrice = contract.getCurrentPrice(1)
      expect(newPrice).toBeGreaterThan(1000)
      
      const sentiment = contract.getSentimentInfo(1)
      expect(sentiment.score).toBe(30)
      expect(sentiment.confidence).toBe(80)
    })

    it('should update sentiment and decrease price for negative sentiment', () => {
      const result = contract.updateSentiment(oracle1, 1, -40, 90)
      expect(result.success).toBeLessThan(1000) // Price should decrease
      
      const newPrice = contract.getCurrentPrice(1)
      expect(newPrice).toBeLessThan(1000)
    })

    it('should reject sentiment update from unauthorized oracle', () => {
      const result = contract.updateSentiment('ST1UNAUTHORIZED', 1, 50, 80)
      expect(result.error).toBe('ERR_UNAUTHORIZED')
    })

    it('should reject invalid sentiment scores', () => {
      const result1 = contract.updateSentiment(oracle1, 1, 150, 80) // > 100
      expect(result1.error).toBe('ERR_INVALID_SENTIMENT')
      
      const result2 = contract.updateSentiment(oracle1, 1, -150, 80) // < -100
      expect(result2.error).toBe('ERR_INVALID_SENTIMENT')
      
      const result3 = contract.updateSentiment(oracle1, 1, 50, 150) // confidence > 100
      expect(result3.error).toBe('ERR_INVALID_SENTIMENT')
    })

    it('should cap price adjustments at maximum allowed', () => {
      // Test with extreme sentiment that would exceed max adjustment
      contract.updateSentiment(oracle1, 1, 100, 100) // Maximum positive
      const highPrice = contract.getCurrentPrice(1)
      
      // Price increase should be capped at 50% (maxPriceAdjustment)
      const maxExpectedPrice = 1000 + (1000 * 0.5) // 1500
      expect(highPrice).toBeLessThanOrEqual(maxExpectedPrice)
    })

    it('should not allow price to go below minimum floor', () => {
      // Add product with low base price
      contract.addProduct(owner, 2, 150)
      
      // Apply maximum negative sentiment
      contract.updateSentiment(oracle1, 2, -100, 100)
      const finalPrice = contract.getCurrentPrice(2)
      
      // Price should not go below minimum floor (100)
      expect(finalPrice).toBeGreaterThanOrEqual(100)
    })
  })

  describe('Price Calculation Logic', () => {
    beforeEach(() => {
      contract.addProduct(owner, 1, 1000)
      contract.authorizeOracle(owner, oracle1)
    })

    it('should calculate correct price adjustments', () => {
      // Test specific calculation: sentiment=20, confidence=75
      // Expected adjustment: (20 * 75) / 10000 = 0.15%
      contract.updateSentiment(oracle1, 1, 20, 75)
      const price = contract.getCurrentPrice(1)
      
      // With 0.15% adjustment on 1000 base price, expect minimal change
      // Due to integer math, might round to 0, so price should be close to base
      expect(price).toBeGreaterThanOrEqual(1000)
      expect(price).toBeLessThan(1020) // Should be small increase
    })

    it('should handle zero sentiment correctly', () => {
      contract.updateSentiment(oracle1, 1, 0, 100)
      const price = contract.getCurrentPrice(1)
      expect(price).toBe(1000) // No change expected
    })

    it('should handle zero confidence correctly', () => {
      contract.updateSentiment(oracle1, 1, 50, 0)
      const price = contract.getCurrentPrice(1)
      expect(price).toBe(1000) // No change expected due to zero confidence
    })
  })

  describe('Edge Cases', () => {
    beforeEach(() => {
      contract.addProduct(owner, 1, 1000)
      contract.authorizeOracle(owner, oracle1)
    })

    it('should handle product that does not exist', () => {
      const result = contract.updateSentiment(oracle1, 999, 50, 80)
      expect(result.error).toBe('ERR_INVALID_PRODUCT')
    })

    it('should return current price when no sentiment data exists', () => {
      const price = contract.getCurrentPrice(1)
      expect(price).toBe(1000) // Should return base price
    })

    it('should handle multiple sentiment updates correctly', () => {
      // First update: positive sentiment
      contract.updateSentiment(oracle1, 1, 30, 80)
      const firstPrice = contract.getCurrentPrice(1)
      
      // Second update: negative sentiment
      contract.updateSentiment(oracle1, 1, -20, 70)
      const secondPrice = contract.getCurrentPrice(1)
      
      expect(firstPrice).toBeGreaterThan(1000)
      expect(secondPrice).toBeLessThan(firstPrice)
    })
  })
})
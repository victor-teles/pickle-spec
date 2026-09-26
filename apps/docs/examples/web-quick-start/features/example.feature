@pickle:state:active
Feature: Home page

  Scenario: Visitor opens the home page
    Given I am on the home page
    Then "Example Domain" should be visible

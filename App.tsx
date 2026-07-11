import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ActivityIndicator,
  Alert
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { NavigationContainer, useIsFocused } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import * as Notifications from 'expo-notifications';
import {
  migrateDbIfNeeded,
  fetchUser,
  updateUser,
  fetchTransactions,
  addTransaction,
  deleteTransaction,
  resetDatabase,
  User,
  Transaction
} from './src/database/db';

// 1. Configure Expo Notification Handler
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// 2. Schedule local notification at 10:00 PM (22:00) every night for VaultWise
async function scheduleDailySavingsReminder() {
  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    
    if (finalStatus !== 'granted') {
      console.log('Permission not granted for local notifications.');
      return;
    }

    // Cancel existing reminders to prevent duplicates
    await Notifications.cancelAllScheduledNotificationsAsync();

    // Schedule daily recurring reminder
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '🎯 VaultWise Savings Reminder',
        body: "Time for your nightly savings review! Open VaultWise to log today's activities and view your target projection.",
        sound: true,
        priority: Notifications.AndroidNotificationPriority.HIGH,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.CALENDAR,
        hour: 22,
        minute: 0,
        repeats: true,
      },
    });
    console.log('Daily saving reminder scheduled at 10:00 PM.');
  } catch (error) {
    console.error('Failed to configure notifications:', error);
  }
}

// 3. Cross-platform confirmation utility for web and mobile
const showConfirmation = (title: string, message: string, onConfirm: () => void) => {
  if (Platform.OS === 'web') {
    const confirm = window.confirm(`${title}\n\n${message}`);
    if (confirm) {
      onConfirm();
    }
  } else {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes, Proceed', style: 'destructive', onPress: onConfirm }
    ]);
  }
};

const Tab = createBottomTabNavigator();

// Format Helper for PKR
const formatCurrency = (val: number) => {
  return 'Rs ' + val.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

export default function App() {
  useEffect(() => {
    scheduleDailySavingsReminder();
  }, []);

  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName="saving_app.db" onInit={migrateDbIfNeeded}>
        <AppContent />
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}

// App content wrapper to centralize database state and manage onboarding redirects
function AppContent() {
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [user, setUser] = useState<User>({ starting_balance: 0.0, desired_goal: 0.0 });
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAllData = async () => {
    try {
      const userData = await fetchUser(db);
      const txData = await fetchTransactions(db);
      setUser(userData);
      setTransactions(txData);
    } catch (e) {
      console.error('Failed to load database data:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllData();
  }, []);

  if (loading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#6366F1" />
        <Text style={styles.loadingText}>Connecting to VaultWise database...</Text>
      </SafeAreaView>
    );
  }

  // Onboarding Setup view: Gated access when desired_goal is 0
  if (user.desired_goal === 0) {
    return <OnboardingScreen onOnboarded={loadAllData} />;
  }

  return (
    <NavigationContainer>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          tabBarIcon: ({ color, size }) => {
            const icon = route.name === 'Tracker' ? '🎯' : '📊';
            return <Text style={{ fontSize: size - 2, color }}>{icon}</Text>;
          },
          tabBarActiveTintColor: '#6366F1',
          tabBarInactiveTintColor: '#9CA3AF',
          tabBarStyle: {
            backgroundColor: '#161A26',
            borderTopColor: '#2A2F42',
            paddingBottom: insets.bottom > 0 ? insets.bottom : 8,
            paddingTop: 8,
            height: 60 + (insets.bottom > 0 ? insets.bottom : 8),
            borderTopWidth: 1,
          },
          tabBarLabelStyle: {
            fontSize: 12,
            fontWeight: '600',
            marginBottom: insets.bottom > 0 ? 0 : 4,
          },
          headerShown: false,
        })}
      >
        <Tab.Screen name="Tracker">
          {props => (
            <HomeScreen
              {...props}
              user={user}
              transactions={transactions}
              onRefresh={loadAllData}
            />
          )}
        </Tab.Screen>
        <Tab.Screen name="Analytics">
          {props => (
            <AnalyticsScreen
              {...props}
              transactions={transactions}
              onRefresh={loadAllData}
            />
          )}
        </Tab.Screen>
      </Tab.Navigator>
    </NavigationContainer>
  );
}

// ==================== ONBOARDING SETUP SCREEN ====================
interface OnboardingScreenProps {
  onOnboarded: () => Promise<void>;
}

function OnboardingScreen({ onOnboarded }: OnboardingScreenProps) {
  const db = useSQLiteContext();
  const [starting, setStarting] = useState('');
  const [goal, setGoal] = useState('');
  const [loading, setLoading] = useState(false);

  const handleInitialize = async () => {
    const startingVal = parseFloat(starting) || 0;
    const goalVal = parseFloat(goal);

    if (isNaN(startingVal) || startingVal < 0) {
      Alert.alert('Validation Error', 'Please enter a valid starting balance (e.g. 0 or higher).');
      return;
    }
    if (isNaN(goalVal) || goalVal <= 0) {
      Alert.alert('Validation Error', 'Please enter an explicit Desired Goal greater than 0.');
      return;
    }

    try {
      setLoading(true);
      await updateUser(db, startingVal, goalVal);
      await onOnboarded();
    } catch (e) {
      console.error(e);
      Alert.alert('Error', 'Failed to save configurations.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.loadingContainer}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.onboardWrapper}
      >
        <ScrollView
          style={styles.onboardScrollWrapper}
          contentContainerStyle={styles.onboardScroll}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.onboardTitle}>🔒 VaultWise</Text>
          <Text style={styles.onboardSubtitle}>Configure Your Financial Vault</Text>

          <View style={styles.onboardCard}>
            <Text style={styles.onboardInstruction}>
              Please enter your starting balance and desired saving goal to open your vault.
            </Text>

            <Text style={styles.inputLabel}>Current Starting Balance (PKR / Rs)</Text>
            <TextInput
              style={styles.input}
              value={starting}
              onChangeText={setStarting}
              keyboardType="numeric"
              placeholder="e.g. 15000"
              placeholderTextColor="#6B7280"
            />

            <Text style={styles.inputLabel}>Desired Goal Target (PKR / Rs)</Text>
            <TextInput
              style={styles.input}
              value={goal}
              onChangeText={setGoal}
              keyboardType="numeric"
              placeholder="e.g. 100000"
              placeholderTextColor="#6B7280"
            />

            <TouchableOpacity style={styles.onboardBtn} onPress={handleInitialize} disabled={loading}>
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.onboardBtnText}>Initialize Vault</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ==================== TRACKER / HOME SCREEN ====================
interface HomeScreenProps {
  user: User;
  transactions: Transaction[];
  onRefresh: () => Promise<void>;
}

function HomeScreen({ user, transactions, onRefresh }: HomeScreenProps) {
  const db = useSQLiteContext();
  const isFocused = useIsFocused();

  // Local component loading state
  const [submitting, setSubmitting] = useState(false);

  // Settings Fields States
  const [inputStarting, setInputStarting] = useState(user.starting_balance.toString());
  const [inputGoal, setInputGoal] = useState(user.desired_goal.toString());
  const [isEditingSettings, setIsEditingSettings] = useState(false);

  // Add Transaction Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [txAmount, setTxAmount] = useState('');
  const [txType, setTxType] = useState<'income' | 'expense'>('income');
  const [txDescription, setTxDescription] = useState('');

  // Keep input fields aligned if user state is updated elsewhere (e.g. reset)
  useEffect(() => {
    setInputStarting(user.starting_balance.toString());
    setInputGoal(user.desired_goal.toString());
  }, [user]);

  // Sync data whenever screen gains focus
  useEffect(() => {
    if (isFocused) {
      onRefresh();
    }
  }, [isFocused]);

  // Update Settings handler
  const handleSaveSettings = async () => {
    const startingVal = parseFloat(inputStarting);
    const goalVal = parseFloat(inputGoal);

    if (isNaN(startingVal) || startingVal < 0) {
      Alert.alert('Validation Error', 'Please enter a valid starting balance.');
      return;
    }
    if (isNaN(goalVal) || goalVal <= 0) {
      Alert.alert('Validation Error', 'Goal must be greater than 0.');
      return;
    }

    try {
      setSubmitting(true);
      await updateUser(db, startingVal, goalVal);
      await onRefresh();
      setIsEditingSettings(false);
      Alert.alert('Settings Updated', 'Your saving goal details have been saved.');
    } catch (e) {
      console.error(e);
      Alert.alert('Error', 'Failed to update settings.');
    } finally {
      setSubmitting(false);
    }
  };

  // Reset App Database handler: Completely wipes database and forces onboarding redirect
  const handleResetApp = () => {
    showConfirmation(
      '⚠️ Reset Database & Goal',
      'This will drop all configurations, settings, starting balance, and all logged transaction history. This action CANNOT be undone.',
      async () => {
        try {
          setSubmitting(true);
          await resetDatabase(db);
          
          // Refresh parent state: updates user.desired_goal to 0.0 and transactions to []
          // Parent AppContent will detect desired_goal === 0 and route to OnboardingScreen!
          await onRefresh();
          Alert.alert('Success', 'The application database has been reset.');
        } catch (e) {
          console.error(e);
          Alert.alert('Error', 'Failed to reset database.');
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  // Add transaction popup opener
  const handleOpenAddModal = (type: 'income' | 'expense') => {
    setTxType(type);
    setTxAmount('');
    setTxDescription('');
    setIsAddModalOpen(true);
  };

  // Add transaction handler
  const handleAddNewTransaction = async () => {
    const amountVal = parseFloat(txAmount);
    if (isNaN(amountVal) || amountVal <= 0) {
      Alert.alert('Validation Error', 'Please enter a valid positive amount.');
      return;
    }
    const desc = txDescription.trim() || (txType === 'income' ? 'Income Log' : 'Expense Log');

    try {
      setSubmitting(true);
      await addTransaction(db, amountVal, txType, desc);
      await onRefresh();
      
      // Clear and close
      setTxAmount('');
      setTxDescription('');
      setIsAddModalOpen(false);
    } catch (e) {
      console.error(e);
      Alert.alert('Error', 'Failed to add transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  // Delete transaction handler
  const handleDeleteTx = (id: number) => {
    showConfirmation(
      'Delete Transaction',
      'Are you sure you want to remove this record?',
      async () => {
        try {
          setSubmitting(true);
          await deleteTransaction(db, id);
          await onRefresh();
        } catch (e) {
          console.error(e);
          Alert.alert('Error', 'Could not delete transaction.');
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  // Calculations
  const totalIncome = transactions
    .filter(t => t.type === 'income')
    .reduce((sum, t) => sum + t.amount, 0);

  const totalExpense = transactions
    .filter(t => t.type === 'expense')
    .reduce((sum, t) => sum + t.amount, 0);

  const currentBalance = user.starting_balance + totalIncome - totalExpense;
  const remainingGoal = Math.max(0, user.desired_goal - currentBalance);
  
  // Progress ratio
  const progressPercent = user.desired_goal > 0
    ? Math.min(100, Math.max(0, (currentBalance / user.desired_goal) * 100))
    : 0;

  // Determine progress bar color based on percentage
  const getProgressBarColor = () => {
    if (progressPercent < 30) return '#EF4444'; // Red
    if (progressPercent < 75) return '#F59E0B'; // Amber
    return '#10B981'; // Emerald Green
  };

  const formatDate = (timestamp: number) => {
    const date = new Date(timestamp);
    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  };

  // Predictive Logic
  const getGoalProjection = () => {
    if (currentBalance >= user.desired_goal) {
      return {
        status: 'achieved',
        message: '🎉 Congratulations! You have fully achieved your desired saving goal!',
        dailyRate: 0,
        daysLeft: 0
      };
    }

    if (transactions.length === 0) {
      return {
        status: 'no_data',
        message: '💡 Tip: Add transactions (income/expense) over time to calculate average daily savings and goal projections.',
        dailyRate: 0,
        daysLeft: 0
      };
    }

    // Oldest transaction date
    const oldestTimestamp = Math.min(...transactions.map(t => t.timestamp));
    const timeDiffMs = Date.now() - oldestTimestamp;
    const oneDayMs = 24 * 60 * 60 * 1000;
    
    // Average elapsed days (minimum 1 day to avoid divisor issues)
    const elapsedDays = Math.max(1, timeDiffMs / oneDayMs);
    
    // Net cash savings from the transactions
    const netTransactions = totalIncome - totalExpense;
    
    const dailyRate = netTransactions / elapsedDays;

    if (dailyRate <= 0) {
      return {
        status: 'negative_rate',
        message: `⚠️ Average savings rate is negative or flat (${formatCurrency(dailyRate)}/day). Increase income or cut expenses to reach your goal.`,
        dailyRate,
        daysLeft: null
      };
    }

    const daysLeft = Math.ceil(remainingGoal / dailyRate);
    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + daysLeft);

    const dateStr = targetDate.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });

    return {
      status: 'on_track',
      message: `📈 Saving average: ${formatCurrency(dailyRate)}/day\nEst. days remaining: ${daysLeft} day${daysLeft > 1 ? 's' : ''} (Target: ${dateStr})`,
      dailyRate,
      daysLeft
    };
  };

  const projection = getGoalProjection();

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.headerTitle}>🔒 VaultWise</Text>
        <Text style={styles.headerSubtitle}>Smart Financial Vault</Text>
      </View>

      {submitting && (
        <View style={styles.submittingIndicator}>
          <ActivityIndicator size="small" color="#6366F1" />
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        
        {/* Balance & Progress card */}
        <View style={styles.dashboardCard}>
          <Text style={styles.cardLabel}>CURRENT VAULT BALANCE</Text>
          <Text style={styles.balanceText}>{formatCurrency(currentBalance)}</Text>
          
          <View style={styles.progressRow}>
            <Text style={styles.progressLabel}>Savings Progress</Text>
            <Text style={styles.progressValue}>{progressPercent.toFixed(1)}%</Text>
          </View>
          
          {/* Custom Progress Bar */}
          <View style={styles.progressBarBg}>
            <View
              style={[
                styles.progressBarFill,
                { width: `${progressPercent}%`, backgroundColor: getProgressBarColor() }
              ]}
            />
          </View>

          <View style={styles.goalsRow}>
            <View>
              <Text style={styles.goalTitle}>Goal Target</Text>
              <Text style={styles.goalValue}>{formatCurrency(user.desired_goal)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.goalTitle}>Remaining</Text>
              <Text style={styles.goalValueHighlight}>{formatCurrency(remainingGoal)}</Text>
            </View>
          </View>
        </View>

        {/* Quick Action Buttons */}
        <View style={styles.actionButtonsRow}>
          <TouchableOpacity
            style={[styles.actionBtn, styles.incomeActionBtn]}
            onPress={() => handleOpenAddModal('income')}
          >
            <Text style={styles.actionBtnText}>🟢 Add Income</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.actionBtn, styles.expenseActionBtn]}
            onPress={() => handleOpenAddModal('expense')}
          >
            <Text style={styles.actionBtnText}>🔴 Add Expense</Text>
          </TouchableOpacity>
        </View>

        {/* Forecast / Predictive Box */}
        <View style={styles.forecastCard}>
          <Text style={styles.cardSectionTitle}>🔮 Saving Goal Projection</Text>
          <Text style={styles.forecastText}>{projection.message}</Text>
        </View>

        {/* Settings Form Deck */}
        <View style={styles.settingsCard}>
          <View style={styles.settingsHeader}>
            <Text style={styles.cardSectionTitle}>⚙️ Settings</Text>
            {!isEditingSettings ? (
              <TouchableOpacity
                onPress={() => setIsEditingSettings(true)}
                style={styles.editBtn}
              >
                <Text style={styles.editBtnText}>Edit Configuration</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={() => setIsEditingSettings(false)}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
            )}
          </View>

          {!isEditingSettings ? (
            <View>
              <View style={styles.settingsReadout}>
                <View style={styles.readoutItem}>
                  <Text style={styles.readoutLabel}>Starting Balance</Text>
                  <Text style={styles.readoutVal}>{formatCurrency(user.starting_balance)}</Text>
                </View>
                <View style={styles.readoutItem}>
                  <Text style={styles.readoutLabel}>Desired Saving Goal</Text>
                  <Text style={styles.readoutVal}>{formatCurrency(user.desired_goal)}</Text>
                </View>
              </View>

              <TouchableOpacity style={styles.resetSettingsBtn} onPress={handleResetApp}>
                <Text style={styles.resetSettingsText}>⚠️ Reset Goal & Data</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.settingsForm}>
              <Text style={styles.inputLabel}>Starting Balance (PKR / Rs)</Text>
              <TextInput
                style={styles.input}
                value={inputStarting}
                onChangeText={setInputStarting}
                keyboardType="numeric"
                placeholder="e.g. 25000"
                placeholderTextColor="#6B7280"
              />

              <Text style={styles.inputLabel}>Desired Goal Target (PKR / Rs)</Text>
              <TextInput
                style={styles.input}
                value={inputGoal}
                onChangeText={setInputGoal}
                keyboardType="numeric"
                placeholder="e.g. 500000"
                placeholderTextColor="#6B7280"
              />

              <TouchableOpacity style={styles.saveSettingsBtn} onPress={handleSaveSettings}>
                <Text style={styles.saveSettingsText}>Save Settings</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.resetSettingsBtn} onPress={handleResetApp}>
                <Text style={styles.resetSettingsText}>⚠️ Reset Goal & Data</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Ledger Activity Section */}
        <View style={styles.ledgerHeader}>
          <Text style={styles.ledgerTitle}>📋 Transaction Activity</Text>
        </View>

        {transactions.length === 0 ? (
          <View style={styles.emptyLedgerContainer}>
            <Text style={styles.emptyLedgerText}>No transactions logged yet.</Text>
            <Text style={styles.emptyLedgerSubtext}>Use the Add Income or Add Expense buttons above to record entries.</Text>
          </View>
        ) : (
          transactions.map(item => (
            <View key={item.id} style={styles.txRow}>
              <View style={styles.txMainInfo}>
                <Text style={styles.txDescription}>{item.description}</Text>
                <Text style={styles.txDate}>{formatDate(item.timestamp)}</Text>
              </View>
              <View style={styles.txRightCol}>
                <Text
                  style={[
                    styles.txAmountText,
                    { color: item.type === 'income' ? '#10B981' : '#EF4444' }
                  ]}
                >
                  {item.type === 'income' ? '+' : '-'}{formatCurrency(item.amount)}
                </Text>
                <TouchableOpacity
                  onPress={() => handleDeleteTx(item.id)}
                  style={styles.deleteTxBtn}
                >
                  <Text style={styles.deleteTxBtnText}>Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Add Transaction Modal */}
      <Modal
        visible={isAddModalOpen}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsAddModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {txType === 'income' ? '🟢 Add Income' : '🔴 Add Expense'}
            </Text>

            <Text style={styles.inputLabel}>Amount (PKR / Rs)</Text>
            <TextInput
              style={styles.input}
              value={txAmount}
              onChangeText={setTxAmount}
              keyboardType="numeric"
              placeholder="e.g. 5000"
              placeholderTextColor="#6B7280"
              autoFocus
            />

            <Text style={styles.inputLabel}>Description / Label (Optional)</Text>
            <TextInput
              style={styles.input}
              value={txDescription}
              onChangeText={setTxDescription}
              placeholder={txType === 'income' ? 'e.g. Paycheck, Freelance' : 'e.g. Groceries, Rent'}
              placeholderTextColor="#6B7280"
            />

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => {
                  setTxAmount('');
                  setTxDescription('');
                  setIsAddModalOpen(false);
                }}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSaveBtn}
                onPress={handleAddNewTransaction}
              >
                <Text style={styles.modalSaveText}>
                  {txType === 'income' ? 'Log Income' : 'Log Expense'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

// ==================== ANALYTICS SCREEN ====================
interface AnalyticsScreenProps {
  transactions: Transaction[];
  onRefresh: () => Promise<void>;
}

function AnalyticsScreen({ transactions, onRefresh }: AnalyticsScreenProps) {
  const isFocused = useIsFocused();

  useEffect(() => {
    if (isFocused) {
      onRefresh();
    }
  }, [isFocused]);

  // Aggregate metrics by period
  const now = Date.now();
  
  // Daily: since midnight today
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const dailyTxs = transactions.filter(t => t.timestamp >= todayStart.getTime());

  // Weekly: last 7 days
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
  const weeklyTxs = transactions.filter(t => t.timestamp >= sevenDaysAgo);

  // Monthly: last 30 days
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
  const monthlyTxs = transactions.filter(t => t.timestamp >= thirtyDaysAgo);

  const getAggregates = (txs: Transaction[]) => {
    const income = txs.filter(t => t.type === 'income').reduce((sum, t) => sum + t.amount, 0);
    const expense = txs.filter(t => t.type === 'expense').reduce((sum, t) => sum + t.amount, 0);
    const net = income - expense;
    return { income, expense, net };
  };

  const daily = getAggregates(dailyTxs);
  const weekly = getAggregates(weeklyTxs);
  const monthly = getAggregates(monthlyTxs);

  const renderCard = (title: string, data: { income: number; expense: number; net: number }, subtitle: string) => {
    const maxVal = Math.max(data.income, data.expense, 1);
    const netColor = data.net >= 0 ? '#10B981' : '#EF4444';

    return (
      <View style={styles.analyticsCard}>
        <View style={styles.analyticsCardHeader}>
          <View>
            <Text style={styles.analyticsCardTitle}>{title}</Text>
            <Text style={styles.analyticsCardSubtitle}>{subtitle}</Text>
          </View>
          <Text style={[styles.analyticsNetValue, { color: netColor }]}>
            {data.net >= 0 ? '+' : ''}{formatCurrency(data.net)}
          </Text>
        </View>

        {/* Visual Bar Chart */}
        <View style={styles.chartContainer}>
          <View style={styles.chartRow}>
            <View style={styles.chartLabelRow}>
              <Text style={styles.chartLabelText}>🟢 Income</Text>
              <Text style={styles.chartValueText}>{formatCurrency(data.income)}</Text>
            </View>
            <View style={styles.chartBarBg}>
              <View
                style={[
                  styles.chartBarFillGreen,
                  { width: `${(data.income / maxVal) * 100}%` }
                ]}
              />
            </View>
          </View>

          <View style={styles.chartRow}>
            <View style={styles.chartLabelRow}>
              <Text style={styles.chartLabelText}>🔴 Expense</Text>
              <Text style={styles.chartValueText}>{formatCurrency(data.expense)}</Text>
            </View>
            <View style={styles.chartBarBg}>
              <View
                style={[
                  styles.chartBarFillRed,
                  { width: `${(data.expense / maxVal) * 100}%` }
                ]}
              />
            </View>
          </View>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.headerTitle}>📊 Savings Analytics</Text>
        <Text style={styles.headerSubtitle}>Daily, Weekly, & Monthly Performance</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {renderCard('Daily Performance', daily, 'Aggregate summary for today')}
        {renderCard('Weekly Performance', weekly, 'Aggregate summary for the last 7 days')}
        {renderCard('Monthly Performance', monthly, 'Aggregate summary for the last 30 days')}

        {/* Overall Statistics card */}
        <View style={styles.statsOverviewCard}>
          <Text style={styles.statsCardTitle}>Overall Statistics Summary</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statsGridItem}>
              <Text style={styles.statsGridLabel}>Total Entries</Text>
              <Text style={styles.statsGridValue}>{transactions.length}</Text>
            </View>
            <View style={styles.statsGridItem}>
              <Text style={styles.statsGridLabel}>Daily Avg Transactions</Text>
              <Text style={styles.statsGridValue}>
                {transactions.length > 0
                  ? (transactions.length / Math.max(1, (now - Math.min(...transactions.map(t => t.timestamp))) / (24 * 60 * 60 * 1000))).toFixed(1)
                  : '0.0'}
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// ==================== STYLESHEET ====================
const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: '#0D0E15',
    justifyContent: 'center',
    alignItems: 'center'
  },
  loadingText: {
    color: '#9CA3AF',
    marginTop: 12,
    fontSize: 15,
    fontFamily: Platform.OS === 'ios' ? 'System' : 'sans-serif'
  },
  container: {
    flex: 1,
    backgroundColor: '#0D0E15'
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 45 : 15,
    paddingBottom: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#161A26'
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: 'bold',
    color: '#FFFFFF',
    letterSpacing: 0.5
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#6366F1',
    fontWeight: '600',
    marginTop: 2,
    letterSpacing: 0.8,
    textTransform: 'uppercase'
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40
  },
  dashboardCard: {
    backgroundColor: '#161A26',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#2A2F42',
    marginBottom: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#9CA3AF',
    letterSpacing: 1.5,
    marginBottom: 6
  },
  balanceText: {
    fontSize: 34,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 20
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6
  },
  progressLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#D1D5DB'
  },
  progressValue: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#FFFFFF'
  },
  progressBarBg: {
    height: 12,
    backgroundColor: '#1F2433',
    borderRadius: 6,
    overflow: 'hidden',
    marginBottom: 16
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 6
  },
  goalsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#2A2F42',
    paddingTop: 12
  },
  goalTitle: {
    fontSize: 11,
    color: '#9CA3AF',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 3
  },
  goalValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  goalValueHighlight: {
    fontSize: 16,
    fontWeight: '700',
    color: '#F59E0B'
  },
  actionButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 20
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 3
  },
  incomeActionBtn: {
    backgroundColor: '#10B9811A',
    borderColor: '#10B981',
    marginRight: 8
  },
  expenseActionBtn: {
    backgroundColor: '#EF44441A',
    borderColor: '#EF4444',
    marginLeft: 8
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15
  },
  forecastCard: {
    backgroundColor: '#1A1829',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#4338CA',
    marginBottom: 20
  },
  cardSectionTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 8
  },
  forecastText: {
    fontSize: 14,
    color: '#D1D5DB',
    lineHeight: 20
  },
  settingsCard: {
    backgroundColor: '#161A26',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#2A2F42',
    marginBottom: 20
  },
  settingsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12
  },
  editBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: '#2A2F42',
    borderRadius: 8
  },
  editBtnText: {
    fontSize: 11,
    color: '#6366F1',
    fontWeight: '700'
  },
  cancelBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: '#EF444422',
    borderRadius: 8
  },
  cancelBtnText: {
    fontSize: 11,
    color: '#EF4444',
    fontWeight: '700'
  },
  settingsReadout: {
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  readoutItem: {
    flex: 1
  },
  readoutLabel: {
    fontSize: 11,
    color: '#9CA3AF',
    marginBottom: 2
  },
  readoutVal: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF'
  },
  settingsForm: {
    marginTop: 8
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#9CA3AF',
    marginBottom: 6,
    marginTop: 10
  },
  input: {
    backgroundColor: '#1F2433',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#2D354B',
    marginBottom: 12
  },
  saveSettingsBtn: {
    backgroundColor: '#6366F1',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8
  },
  saveSettingsText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15
  },
  resetSettingsBtn: {
    backgroundColor: '#EF44441A',
    borderColor: '#EF4444',
    borderWidth: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 16
  },
  resetSettingsText: {
    color: '#EF4444',
    fontWeight: 'bold',
    fontSize: 14
  },
  ledgerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 12
  },
  ledgerTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#FFFFFF'
  },
  emptyLedgerContainer: {
    alignItems: 'center',
    paddingVertical: 30
  },
  emptyLedgerText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#9CA3AF',
    marginBottom: 4
  },
  emptyLedgerSubtext: {
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
    paddingHorizontal: 30
  },
  txRow: {
    backgroundColor: '#161A26',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#2A2F42',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10
  },
  txMainInfo: {
    flex: 1,
    paddingRight: 10
  },
  txDescription: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 4
  },
  txDate: {
    fontSize: 11,
    color: '#6B7280'
  },
  txRightCol: {
    alignItems: 'flex-end'
  },
  txAmountText: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4
  },
  deleteTxBtn: {
    paddingVertical: 2,
    paddingHorizontal: 6
  },
  deleteTxBtnText: {
    fontSize: 11,
    color: '#EF4444',
    fontWeight: '600'
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: '#00000088',
    justifyContent: 'flex-end'
  },
  modalCard: {
    backgroundColor: '#161A26',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderWidth: 1,
    borderColor: '#2A2F42',
    paddingBottom: Platform.OS === 'ios' ? 40 : 24
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 16
  },
  modalBtnRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12
  },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#2A2F42',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginRight: 8
  },
  modalCancelText: {
    color: '#D1D5DB',
    fontWeight: '700',
    fontSize: 15
  },
  modalSaveBtn: {
    flex: 1,
    backgroundColor: '#6366F1',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginLeft: 8
  },
  modalSaveText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15
  },
  submittingIndicator: {
    paddingVertical: 6,
    backgroundColor: '#161A26',
    justifyContent: 'center',
    alignItems: 'center'
  },

  // Onboarding styles
  onboardWrapper: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center'
  },
  onboardScrollWrapper: {
    flex: 1,
    width: '100%'
  },
  onboardScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 30,
    width: '100%'
  },
  onboardTitle: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center'
  },
  onboardSubtitle: {
    fontSize: 14,
    color: '#6366F1',
    fontWeight: '600',
    marginBottom: 32,
    textAlign: 'center',
    letterSpacing: 0.8,
    textTransform: 'uppercase'
  },
  onboardCard: {
    backgroundColor: '#161A26',
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: '#2A2F42',
    width: '90%',
    maxWidth: 400,
    alignSelf: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8
  },
  onboardInstruction: {
    fontSize: 14,
    color: '#9CA3AF',
    lineHeight: 20,
    marginBottom: 20,
    textAlign: 'center'
  },
  onboardBtn: {
    backgroundColor: '#6366F1',
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 18,
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4
  },
  onboardBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 16
  },

  // Analytics Screen Styles
  analyticsCard: {
    backgroundColor: '#161A26',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#2A2F42',
    marginBottom: 20
  },
  analyticsCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#2A2F42',
    paddingBottom: 12,
    marginBottom: 16
  },
  analyticsCardTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#FFFFFF'
  },
  analyticsCardSubtitle: {
    fontSize: 11,
    color: '#9CA3AF',
    marginTop: 2
  },
  analyticsNetValue: {
    fontSize: 18,
    fontWeight: 'bold'
  },
  chartContainer: {
    marginTop: 4
  },
  chartRow: {
    marginBottom: 14
  },
  chartLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6
  },
  chartLabelText: {
    fontSize: 13,
    color: '#D1D5DB',
    fontWeight: '500'
  },
  chartValueText: {
    fontSize: 13,
    color: '#FFFFFF',
    fontWeight: '600'
  },
  chartBarBg: {
    height: 8,
    backgroundColor: '#1F2433',
    borderRadius: 4,
    overflow: 'hidden'
  },
  chartBarFillGreen: {
    height: '100%',
    backgroundColor: '#10B981',
    borderRadius: 4
  },
  chartBarFillRed: {
    height: '100%',
    backgroundColor: '#EF4444',
    borderRadius: 4
  },
  statsOverviewCard: {
    backgroundColor: '#161A26',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#2A2F42',
    marginBottom: 20
  },
  statsCardTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 12
  },
  statsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  statsGridItem: {
    flex: 1,
    backgroundColor: '#1F2433',
    borderRadius: 12,
    padding: 14,
    marginHorizontal: 4,
    borderWidth: 1,
    borderColor: '#2A2F42'
  },
  statsGridLabel: {
    fontSize: 11,
    color: '#9CA3AF',
    marginBottom: 4
  },
  statsGridValue: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#FFFFFF'
  }
});
